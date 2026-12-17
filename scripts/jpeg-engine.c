// Isolated, in-memory, single operation per instance. All components are
// returned in interleaved sample order. PDF Decode arrays, APP14 inversion,
// Photoshop channel conventions and metadata belong to the caller.
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "jpeglib.h"
#include "jerror.h"

#define EXPORT(n) __attribute__((export_name(n)))
static volatile int fault;
static unsigned char *result;
static unsigned long result_size;
static int width, height, channels, adobe, model, progressive;

static void fail(int code) {
  fault = code;
  __builtin_trap();
}
static void fatal(j_common_ptr c) { fail(c->err->msg_code); }
static void monitor(j_common_ptr c) {
  struct jpeg_decompress_struct *d = (struct jpeg_decompress_struct *)c;
  if (d->input_scan_number > 256 ||
      (uint64_t)d->input_scan_number * width * height > 1200000000ULL) fail(-9);
}
static void message(j_common_ptr c, int level) {
  if (level < 0 && c->err->msg_code != JWRN_EXTRANEOUS_DATA &&
      c->err->msg_code != JWRN_JFIF_MAJOR) fatal(c);
}
static void reset(j_common_ptr c) {
  c->err->num_warnings = 0;
  c->err->msg_code = 0;
}
static void noop(j_common_ptr c) { (void)c; }
static void format(j_common_ptr c, char *buf) { (void)c; buf[0] = 0; }
static struct jpeg_error_mgr errors = {
  .error_exit = fatal, .emit_message = message, .reset_error_mgr = reset,
  .output_message = noop, .format_message = format
};
static void shape(int w, int h, int n) {
  if (w <= 0 || w > 16384 || h <= 0 || h > 16384 || w*h > 40000000 ||
      (n != 1 && n != 3 && n != 4)) fail(-1);
  width = w; height = h; channels = n;
}
EXPORT("errorCode") int error_code(void) { return fault; }
EXPORT("outputSize") unsigned long output_size(void) { return result_size; }
EXPORT("width") int get_width(void) { return width; }
EXPORT("height") int get_height(void) { return height; }
EXPORT("channels") int get_channels(void) { return channels; }
EXPORT("adobe") int adobe_code(void) { return adobe; }
EXPORT("model") int source_model(void) { return model; }
EXPORT("progressive") int is_progressive(void) { return progressive; }

EXPORT("decode") unsigned char *decode(const unsigned char *in, unsigned long size, int transform,
                                      int expected_w, int expected_h, int expected_n) {
  struct jpeg_decompress_struct d;
  memset(&d, 0, sizeof d);
  d.err = &errors;
  jpeg_create_decompress(&d);
  jpeg_mem_src(&d, in, size);
  if (jpeg_read_header(&d, TRUE) != JPEG_HEADER_OK || d.data_precision != 8) fail(-2);
  shape(d.image_width, d.image_height, d.num_components);
  if ((expected_w && expected_w != width) || (expected_h && expected_h != height) ||
      (expected_n && expected_n != channels)) fail(-10);
  struct jpeg_progress_mgr progress = { .progress_monitor = monitor };
  d.progress = &progress;
  adobe = d.saw_Adobe_marker ? d.Adobe_transform : -1;
  progressive = d.progressive_mode;
  if (transform >= 0 && !d.saw_Adobe_marker) {
    if (channels == 3) d.jpeg_color_space = transform ? JCS_YCbCr : JCS_RGB;
    if (channels == 4) d.jpeg_color_space = transform ? JCS_YCCK : JCS_CMYK;
  }
  model = d.jpeg_color_space;
  d.out_color_space = channels == 1 ? JCS_GRAYSCALE : channels == 4 ? JCS_CMYK : JCS_RGB;
  // The floating point inverse closely matches Photoshop's 8-bit decoder.
  d.dct_method = JDCT_FLOAT;
  d.do_fancy_upsampling = TRUE;
  if (!jpeg_start_decompress(&d) || d.output_components != channels) fail(-3);
  result_size = width * height * channels;
  result = (unsigned char *)malloc(result_size);
  if (!result) fail(-4);
  while (d.output_scanline < d.output_height) {
    JSAMPROW row = result + d.output_scanline * width * channels;
    if (jpeg_read_scanlines(&d, &row, 1) != 1) fail(-5);
  }
  if (!jpeg_finish_decompress(&d)) fail(-6);
  jpeg_destroy_decompress(&d);
  return result;
}

EXPORT("encode") unsigned char *encode(const unsigned char *in, int w, int h, int n, int quality,
                                      int sample, int scans, int dpi, int raw) {
  shape(w, h, n);
  if (quality < 1 || quality > 100 || sample < 0 || sample > 2 || dpi < 1 || dpi > 65535) fail(-7);
  struct jpeg_compress_struct c;
  memset(&c, 0, sizeof c);
  c.err = &errors;
  jpeg_create_compress(&c);
  jpeg_mem_dest(&c, &result, &result_size);
  c.image_width = w; c.image_height = h; c.input_components = n;
  c.in_color_space = n == 1 ? JCS_GRAYSCALE : n == 4 ? JCS_CMYK : JCS_RGB;
  jpeg_set_defaults(&c);
  if (n == 3 && raw) jpeg_set_colorspace(&c, JCS_RGB);
  jpeg_set_quality(&c, quality, TRUE);
  c.dct_method = JDCT_ISLOW;
  c.optimize_coding = TRUE;
  c.density_unit = 1;
  c.X_density = c.Y_density = dpi;
  if (n == 3 && !raw) {
    c.comp_info[0].h_samp_factor = sample > 0 ? 2 : 1;
    c.comp_info[0].v_samp_factor = sample == 2 ? 2 : 1;
  }
  if (scans) jpeg_simple_progression(&c);
  jpeg_start_compress(&c, TRUE);
  while (c.next_scanline < c.image_height) {
    JSAMPROW row = (JSAMPROW)(in + c.next_scanline * w * n);
    if (jpeg_write_scanlines(&c, &row, 1) != 1) fail(-8);
  }
  jpeg_finish_compress(&c);
  jpeg_destroy_compress(&c);
  return result;
}
