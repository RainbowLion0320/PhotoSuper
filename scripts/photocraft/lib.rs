//! PhotoSuper bindings for PhotoCraft object selection. One short-lived Wasm
//! instance per request. The application only passes straight RGBA samples.
#![allow(dead_code)]
mod segment;
mod inpaint;
mod par;
mod photo_util;
mod poisson;
mod selection;
use segment::{Sampler, grabcut};
use std::cell::RefCell;

#[derive(Clone, Copy)]
pub struct Rect { x0: i32, y0: i32, x1: i32, y1: i32 }
impl Rect {
    fn new(x0: i32, y0: i32, x1: i32, y1: i32) -> Self { Self { x0, y0, x1, y1 } }
    fn from_xywh(x: i32, y: i32, w: i32, h: i32) -> Self { Self::new(x, y, x + w, y + h) }
    fn width(self) -> i32 { (self.x1 - self.x0).max(0) }
    fn height(self) -> i32 { (self.y1 - self.y0).max(0) }
    fn contains(self, x: i32, y: i32) -> bool { x >= self.x0 && x < self.x1 && y >= self.y0 && y < self.y1 }
    fn intersect(self, b: &Self) -> Self {
        Self::new(self.x0.max(b.x0), self.y0.max(b.y0), self.x1.min(b.x1), self.y1.min(b.y1))
    }
    fn inflate(self, n: i32) -> Self { Self::new(self.x0-n, self.y0-n, self.x1+n, self.y1+n) }
}
pub struct Region { pub bbox: Rect, pub mask: Vec<u8> }
pub struct Cancelled;
#[derive(Clone, Copy)]
pub struct Interrupt;
impl Interrupt {
    const NONE: Self = Self;
    // The host can terminate the worker that owns the entire instance.
    fn cancelled(&self) -> bool { false }
    fn progress(&self, _: f32) {}
    fn check(&self) -> Result<(), Cancelled> { Ok(()) }
}

struct Raster<'a> { bytes: &'a [u8], width: usize }
impl Sampler for Raster<'_> {
    fn rgba(&self, r: Rect) -> Vec<[f32; 4]> {
        let mut pixels = Vec::with_capacity((r.width() * r.height()) as usize);
        for y in r.y0..r.y1 {
            let i = (y as usize * self.width + r.x0 as usize) * 4;
            let row = &self.bytes[i..i + r.width() as usize * 4];
            for p in row.chunks_exact(4) {
                pixels.push([0, 1, 2, 3].map(|k| p[k] as f32 / 255.0));
            }
        }
        pixels
    }
}

thread_local! {
    static STORAGE: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

// Four interleaved bytes per pixel: RGB and edit coverage. The caller
// composites the returned colour through the original full-resolution mask.
#[unsafe(no_mangle)]
pub extern "C" fn erase(w: usize, h: usize) -> i32 {
    if !(8..=1024).contains(&w) || !(8..=1024).contains(&h) { return 0; }
    STORAGE.with_borrow_mut(|buf| {
        if buf.len() != w * h * 4 { return 0; }
        let mut img = Vec::with_capacity(w*h*3);
        let mut hole = Vec::with_capacity(w*h);
        for p in buf.chunks_exact(4) {
            img.extend(p[..3].iter().map(|v| *v as f32 / 255.0));
            hole.push(p[3] > 0);
        }
        let params = inpaint::CompleteParams { seed: 1, ..Default::default() };
        let Some(patched) = inpaint::complete(w, h, 3, &img, &hole, &params) else { return 0 };
        for (p, rgb) in buf.chunks_exact_mut(4).zip(patched.chunks_exact(3)) {
            for c in 0..3 { p[c] = (rgb[c] * 255.0).round() as u8; }
            p[3] = 255;
        }
        1
    })
}
const LIMIT: i32 = 2048;
#[unsafe(no_mangle)]
pub extern "C" fn buffer(w: i32, h: i32) -> *mut u8 {
    if !(2..=LIMIT).contains(&w) || !(2..=LIMIT).contains(&h) {
        return std::ptr::null_mut();
    }
    STORAGE.with_borrow_mut(|buf| {
        buf.resize((w * h * 4) as usize, 0);
        buf.as_mut_ptr()
    })
}

// Return the mask in the first w*h bytes of the same storage. A rectangle
// is a strict editing boundary, including at antialiased edge pixels.
#[unsafe(no_mangle)]
pub extern "C" fn select(w: i32, h: i32, x: i32, y: i32, rw: i32, rh: i32) -> i32 {
    if !(2..=LIMIT).contains(&w) || !(2..=LIMIT).contains(&h)
        || !(0..w).contains(&x) || !(0..h).contains(&y)
        || !(0..=w-x).contains(&rw) || !(0..=h-y).contains(&rh) { return 0; }
    STORAGE.with_borrow_mut(|buf| {
        if buf.len() != (w * h * 4) as usize { return 0; }
        let source = Raster { bytes: buf, width: w as usize };
        let canvas = Rect::new(0, 0, w, h);
        let point = rw == 0 && rh == 0;
        let limit = if point { canvas } else { Rect::from_xywh(x, y, rw, rh) };
        let found = if point {
            grabcut::object_at(&source, canvas, x as f32, y as f32, grabcut::OBJECT_AT_WORK_PX)
        } else {
            grabcut::object_select(&source, canvas, limit, 160_000)
        };
        let Some(region) = found else { return 0 };
        let b = region.bbox.intersect(&limit);
        // Always read alpha before replacing the corresponding RGBA word.
        for j in 0..h {
            for i in 0..w {
                let n = (j * w + i) as usize;
                buf[n] = if b.contains(i, j) {
                    let at = (j-region.bbox.y0)*region.bbox.width() + i-region.bbox.x0;
                    region.mask[at as usize].min(buf[4*n+3])
                } else { 0 };
            }
        }
        1
    })
}
