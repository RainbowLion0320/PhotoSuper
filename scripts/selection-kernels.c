// PhotoSuper, MIT. Float32 kernels for the bundled local vision models.
// No WASI, libc or host calls. Tensors have interleaved channels
// in multiples of four, and every offset refers to our own linear memory.
#include <wasm_simd128.h>

typedef float Vec __attribute__((vector_size(16)));
#define API(x) __attribute__((export_name(#x)))
static inline Vec load4(const float *p) { return (Vec)wasm_v128_load(p); }
static inline void put(float *p, Vec v) { wasm_v128_store(p,(v128_t)v); }
static inline Vec splat(float x) { return (Vec)wasm_f32x4_splat(x); }
static inline Vec max4(Vec a,Vec b) { return (Vec)wasm_f32x4_pmax((v128_t)a,(v128_t)b); }
static inline void store(float *p,Vec x,int relu) {
  if(relu==3)x=max4(x,x*splat(.1f));
  else if(relu)x=max4(x,splat(0));
  if(relu==2)x=(Vec)wasm_f32x4_pmin((v128_t)x,(v128_t)splat(6));
  put(p,x);
}

API(add)
void add(const float *a,const float *b,float *out,int n,int relu) {
  for(int i=0;i<n;i+=4)store(out+i,load4(a+i)+load4(b+i),relu);
}
API(join)
void join(const float *a,float *out,int area,int from,int to,int count) {
  for(int j=0;j<area;j++,a+=from,out+=to) {
    int c=0;
    for(;c+4<=count;c+=4)put(out+c,load4(a+c));
    for(;c<count;c++)out[c]=a[c];
  }
}
API(shuffle)
void shuffle(const float *a,float *out,int area,int channels) {
  int half=channels/2;
  for(int i=0;i<area;i++,a+=channels,out+=channels)
    for(int j=0;j<half;j++){
      out[j*2]=a[j];out[j*2+1]=a[j+half];
    }
}
API(pool3)
void pool3(const float *a,float *out,int n,int ch){
  for(int y=0;y<n;y+=2)for(int x=0;x<n;x+=2){
    for(int i=0;i<ch;i+=4){
      Vec value=load4(a+(y*n+x)*ch+i);
      for(int r=y?y-1:0;r<=y+1;r++)
        for(int u=x?x-1:0;u<=x+1;u++)
          value=max4(value,load4(a+(r*n+u)*ch+i));
      put(out+i,value);
    }
    out+=ch;
  }
}
API(pool)
void pool(const float *a,float *out,int n,int m,int ch) {
  for(int y=0;y<m;y++)for(int x=0;x<m;x++) {
    const float *p=a+((y*2)*n+x*2)*ch;
    const float *q=y*2+1<n?p+n*ch:p;
    int dx=x*2+1<n?ch:0;
    for(int i=0;i<ch;i+=4) {
      put(out+i,max4(max4(load4(p+i),load4(p+dx+i)),max4(load4(q+i),load4(q+dx+i))));
    }
    out+=ch;
  }
}
API(resize)
void resize(const float *a,float *out,int n,int m,int h,int rows,int ch,int linear) {
  float scale=(float)n/m;
  float vertical=(float)h/rows;
  for(int y=0;y<rows;y++) {
    float sy=linear?(y+.5f)*vertical-.5f:y*vertical;
    int top=sy<0?0:(int)sy;
    int bottom=top+1<h?top+1:top;
    Vec fy=splat(sy<0?0:sy-top);
    for(int x=0;x<m;x++) {
      float sx=linear?(x+.5f)*scale-.5f:x*scale;
      int left=sx<0?0:(int)sx;
      const float *p=a+(top*n+left)*ch;
      if(!linear) {
        for(int i=0;i<ch;i+=4)put(out+i,load4(p+i));
      } else {
        const float *q=a+(bottom*n+left)*ch;
        int dx=left+1<n?ch:0;
        Vec fx=splat(sx<0?0:sx-left);
        for(int i=0;i<ch;i+=4) {
          Vec t=load4(p+i),b=load4(q+i);
          t+=(load4(p+i+dx)-t)*fx;
          b+=(load4(q+i+dx)-b)*fx;
          put(out+i,t+(b-t)*fy);
        }
      }
      out+=ch;
    }
  }
}

// The first half of each IBN channel block uses frozen batch statistics.
// Compute the per-instance half in double precision to avoid cancellation
// on uniform images. The largest block in the fixed graph has 96 channels.
API(ibn)
void ibn(const float *src,float *out,const float *weights,int area,int ch,int relu) {
  int cut=ch/2;
  double sum[48],sq[48];
  float scale[48],offset[48];
  for(int i=0;i<cut;i++){sum[i]=0;sq[i]=0;}
  for(int j=0;j<area;j++)for(int i=0;i<cut;i++){
    double a=src[j*ch+cut+i];
    sum[i]+=a;
    sq[i]+=a*a;
  }
  for(int i=0;i<cut;i++){
    double mean=sum[i]/area;
    scale[i]=1.0/__builtin_sqrt(sq[i]/area-mean*mean+1e-5);
    offset[i]=-mean*scale[i];
  }
  for(int j=0;j<area;j++,src+=ch,out+=ch)for(int i=0;i<cut;i+=4){
    store(out+i,load4(src+i)*load4(weights+i)+load4(weights+i+cut),relu);
    store(out+i+cut,load4(src+i+cut)*load4(scale+i)+load4(offset+i),relu);
  }
}

static void depthwise(const float *src,const float *weights,float *out,int n,int m,int h,int rows,
                      int ch,int k,int stride,int dilation,int pad,int relu) {
  const float *kernel=weights+ch;
  for(int y=0;y<rows;y++)for(int x=0;x<m;x++,out+=ch) {
    for(int i=0;i<ch;i+=4) {
      Vec a=load4(weights+i);
      for(int j=0;j<k;j++) {
        int iy=y*stride+j*dilation-pad;
        if((unsigned)iy>=(unsigned)h)continue;
        for(int l=0;l<k;l++) {
          int ix=x*stride+l*dilation-pad;
          if((unsigned)ix<(unsigned)n)
            a+=load4(src+(iy*n+ix)*ch+i)*load4(kernel+(j*k+l)*ch+i);
        }
      }
      store(out+i,a,relu);
    }
  }
}

static inline void single(const float *src,const float *bias,const float *weights,float *out,
                          int n,int h,int ci,int k,int dilation,int x,int y,int lanes,int relu) {
  Vec sum=load4(bias);
  for(int j=0;j<k;j++) {
    int iy=y+j*dilation;
    if((unsigned)iy>=(unsigned)h)continue;
    for(int l=0;l<k;l++) {
      int ix=x+l*dilation;
      if((unsigned)ix>=(unsigned)n)continue;
      const float *p=src+(iy*n+ix)*ci,*w=weights+(j*k+l)*ci*lanes;
      for(int c=0;c<ci;c++,w+=lanes)sum+=splat(p[c])*load4(w);
    }
  }
  store(out,sum,relu);
}

// Pack 16 output channels together. Four adjacent pixels share the same
// kernel weights, and the accumulators live across the whole input depth.
#define ACCUM(v,base) {Vec z=splat(v);base##0+=z*a;base##1+=z*b;base##2+=z*c;base##3+=z*d;}
#define SAVE(p,base) {store(p,base##0,relu);store((p)+4,base##1,relu);store((p)+8,base##2,relu);store((p)+12,base##3,relu);}
static inline void tile(const float *src,const float *bias,const float *w,float *out,
                        int n,int ci,int co,int k,int dilation,int stride,int relu) {
  Vec u0=load4(bias),u1=load4(bias+4),u2=load4(bias+8),u3=load4(bias+12);
  Vec v0=u0,v1=u1,v2=u2,v3=u3;
  Vec w0=u0,w1=u1,w2=u2,w3=u3;
  Vec t0=u0,t1=u1,t2=u2,t3=u3;
  int dx=ci*stride;
  for(int j=0;j<k;j++)for(int i=0;i<k;i++) {
    const float *p=src+(j*n+i)*ci*dilation;
    for(int s=0;s<ci;s++,p++,w+=16) {
      Vec a=load4(w),b=load4(w+4),c=load4(w+8),d=load4(w+12);
      ACCUM(p[0],u)
      ACCUM(p[dx],v)
      ACCUM(p[2*dx],w)
      ACCUM(p[3*dx],t)
    }
  }
  SAVE(out,u)
  SAVE(out+co,v)
  SAVE(out+co*2,w)
  SAVE(out+co*3,t)
}

API(conv)
void conv(const float *src,float *out,const float *params,int n,int m,int h,int rows,
          int ci,int co,int k,int stride,int dilation,int pad,int groups,int relu) {
  if(groups) {
    depthwise(src,params,out,n,m,h,rows,ci,k,stride,dilation,pad,relu);
    return;
  }
  int block=co%16?4:16;
  for(int oc=0;oc<co;oc+=block) {
    const float *weights=params+co+oc*ci*k*k;
    const float *bias=params+oc;
    for(int y=0;y<rows;y++) {
      int iy=y*stride-pad;
      float *dest=out+oc+y*m*co;
      int full=block==16 && iy>=0 && iy+(k-1)*dilation<h;
      for(int x=0;x<m;) {
        int ix=x*stride-pad;
        if(full && ix>=0 && x+3<m && ix+3*stride+(k-1)*dilation<n) {
          tile(src+(iy*n+ix)*ci,bias,weights,dest,n,ci,co,k,dilation,stride,relu);
          x+=4;
          dest+=4*co;
        }else{
          for(int r=0;r<block;r+=4)
            single(src,bias+r,weights+r,dest+r,n,h,ci,k,dilation,ix,iy,block,relu);
          x++;
          dest+=co;
        }
      }
    }
  }
}
