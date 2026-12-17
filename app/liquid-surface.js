import { applyMesh } from '../core/liquify-mesh.js'
import { surface } from '../core/surface.js'

// The interactive preview uses the same cell-center convention as the
// full-resolution CPU sampler. Only the visible rectangle is drawn. Keep
// the CPU path available for software WebKit or oversized textures.
function renderer(canvas, mesh) {
  const el = document.createElement('canvas')
  const gl = el.getContext('webgl2', {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
  })
  if (!gl) return
  const destroy = () => gl.getExtension('WEBGL_lose_context')?.loseContext()
  const max = gl.getParameter(gl.MAX_TEXTURE_SIZE)
  if (canvas.width > max || canvas.height > max) {
    destroy()
    return
  }
  try {
    const program = gl.createProgram()
    function attach(type, src) {
      const shader = gl.createShader(type)
      gl.shaderSource(shader, src)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader))
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    attach(
      gl.VERTEX_SHADER,
      `#version 300 es
   out vec2 uv;
   void main() {
     vec2 xy=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
     uv=vec2(xy.x,1.-xy.y);
     gl_Position=vec4(2.*xy-1.,0.,1.);
   }`,
    )
    attach(
      gl.FRAGMENT_SHADER,
      `#version 300 es
   precision highp float;
   precision highp sampler2D;
   in vec2 uv;
   uniform sampler2D photo;
   uniform sampler2D field;
   uniform vec2 pitch;
   uniform vec4 crop;
   uniform float amount;
   out vec4 color;
   vec2 node(ivec2 p) {
     return texelFetch(field,clamp(p,ivec2(0),textureSize(field,0)-1),0).rg;
   }
   void main(){
     vec2 xy=crop.xy+uv*crop.zw;
     vec2 grid=xy/pitch-0.5;
     ivec2 cell=ivec2(floor(grid));
     vec2 t=fract(grid);
     vec2 shift=mix(mix(node(cell),node(cell+ivec2(1,0)),t.x),
                    mix(node(cell+ivec2(0,1)),node(cell+ivec2(1,1)),t.x),t.y);
     vec2 pt=xy+shift*pitch*amount;
     vec2 dim=vec2(textureSize(photo,0));
     vec2 edge=clamp(min(pt,dim-pt)+0.5,0.,1.);
     color=texture(photo,pt/dim)*edge.x*edge.y;
   }`,
    )
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
    gl.useProgram(program)
    const at = (k) => gl.getUniformLocation(program, k)
    function sampler(idx, name, filter) {
      gl.activeTexture(gl.TEXTURE0 + idx)
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
      for (const id of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
        gl.texParameteri(gl.TEXTURE_2D, id, filter)
      for (const id of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, id, gl.CLAMP_TO_EDGE)
      gl.uniform1i(at(name), idx)
    }
    sampler(0, 'photo', gl.LINEAR)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    sampler(1, 'field', gl.NEAREST)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, mesh.cols, mesh.rows, 0, gl.RG, gl.FLOAT, null)
    if (gl.getError() !== gl.NO_ERROR) throw Error()
    const crop = at('crop'),
      pitch = at('pitch'),
      range = at('amount')
    let generation
    function draw(ctx, view, state, amount, counter) {
      if (gl.isContextLost()) throw Error()
      const { x, y, width, height, zoom, r } = view
      const left = Math.max(0, x - width / zoom / 2),
        right = Math.min(canvas.width, x + width / zoom / 2)
      const top = Math.max(0, y - height / zoom / 2),
        bottom = Math.min(canvas.height, y + height / zoom / 2)
      const w = right - left,
        h = bottom - top
      if (w <= 0 || h <= 0) return
      const p = Math.min(zoom * r, 1.5, Math.sqrt(3500000 / w / h), max / w, max / h)
      const W = Math.max(1, Math.round(p * w)),
        H = Math.max(1, Math.round(p * h))
      if (el.width !== W) el.width = W
      if (el.height !== H) el.height = H
      gl.viewport(0, 0, W, H)
      gl.uniform4f(crop, left, top, w, h)
      gl.uniform2f(pitch, state.sx, state.sy)
      gl.uniform1f(range, amount)
      if (generation !== counter) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, mesh.cols, mesh.rows, gl.RG, gl.FLOAT, state.mesh.values)
        generation = counter
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      if (gl.getError() !== gl.NO_ERROR) throw Error()
      ctx.drawImage(el, left, top, w, h)
    }
    return { draw, destroy }
  } catch {
    destroy()
  }
}
export function liquidSurface(canvas, mesh) {
  let active = renderer(canvas, mesh),
    input,
    display,
    version
  const { width, height } = canvas
  function draw(ctx, view, state, amount, counter) {
    if (active) {
      try {
        return active.draw(ctx, view, state, amount, counter)
      } catch {
        active.destroy()
        active = null
      }
    }
    if (!input) {
      const s = Math.min(1, Math.sqrt(420000 / width / height))
      const w = Math.max(1, Math.round(width * s)),
        h = Math.max(1, Math.round(height * s))
      display = surface(w, h)
      const g = display.getContext('2d')
      g.drawImage(canvas, 0, 0, w, h)
      input = g.getImageData(0, 0, w, h)
    }
    if (version !== counter) {
      const output = applyMesh(input, state.mesh, amount)
      display.getContext('2d').putImageData(new ImageData(output.data, output.width, output.height), 0, 0)
      version = counter
    }
    ctx.drawImage(display, 0, 0, width, height)
  }
  return { draw, gpu: () => !!active, close: () => active?.destroy() }
}
