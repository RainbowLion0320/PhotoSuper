示例背景 [landscape.png](landscape.png) 使用内置 image_gen 生成。标题、题签、线条和图层组由 PhotoSuper 在启动时分别创建。

```
Use case: photorealistic-natural. Generate a single landscape photograph, horizontal aspect ratio 3:2, full bleed. It will be the background layer in an alpine expedition editorial poster. Premium National Geographic fine art landscape shot on medium format film. A monumental dramatic jagged Italian Dolomites rock spire massif with luminous coral-peach orange alpenglow on snow brushed sheer granite faces, dark blue shadows, above a billowy sea of soft fog that drifts through the deep valleys. The summit peak is right of center (x 66%, y 31%). Quiet smooth deep petrol teal sky, subtle grain, transitioning to pale mistiness near the horizon. Keep the entire upper 30% and the upper left open and dark teal, empty without details, important for later typography. In the foreground dark bluish black slanted mountain ridges recede in layers, rough alpine rocks, on the left rocky outcrop very small single hiker in a vivid red-orange parka standing looking toward the peaks, lower left near x 26%, y 74%, just 5% the height of the frame. Immense scale, natural textures, restrained saturation, cinematic atmospheric depth, delicate analog grain. Avoid graphic elements, no text or letters whatsoever, no borders, no UI, no watermark, no sun disk, no illustration.
```

## Offline face detector

`facefinder.bin` is the unmodified 2013 v3 frontal face classifier in [pico](https://github.com/nenadmarkus/pico/blob/6ed0feb156a66965b0383fa0e1f5cf2573239567/bench/cascades/facefinder). It is used locally for face-aware Liquify when Vision is unavailable. The repository's MIT license is included in `THIRD_PARTY_NOTICES.txt`. SHA-256 `d8014993e7298c7b1865d1f8b855d6dbf4ec5c808bf879e2091ab6837abf90cd`. The evaluation code is local to PhotoSuper. The model contains no user image data.

## Offline ICC transforms

`color-engine.wasm` is the in-memory part of [Little CMS 2.19.1](https://github.com/mm2/Little-CMS/tree/21c582a594fe5279f90c0b93437c398f93bf62b0) and our small C bridge. It has no host access to files or the network. SHA-256 `b67324bffdddead22484058f9de74ae2325e2056aaa746451874132307ed6bd3`.

Rebuild from the repository root with a clean checkout of that revision and [WASI SDK 35](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-35).

```sh
WASI_SDK_PATH=/path/to/wasi-sdk LCMS_ROOT=/path/to/Little-CMS bash scripts/build-color.sh
```

The eleven ICC files under `color/` are unmodified [Compact ICC Profiles](https://github.com/saucecontrol/Compact-ICC-Profiles/tree/bdd84663061bc4ae95ca70decff54f581e27f702/profiles). Compatible color spaces use independent definitions. No Adobe or operating system profile is redistributed. See `THIRD_PARTY_NOTICES.txt` for the MIT and CC0 texts.

## Untagged CMYK lookup table

Run `node scripts/build-cmyk.js` to regenerate `color/generic-cmyk.bin` from the installed MIT-licensed ag-psd codec. It contains a compressed grid of 33 × 33 × 33 normalized RGB nodes and their four float32 ink values. The checked-in file has SHA-256 `65d5fbdc0e4f494d7e774edda2fedbb3513139ebf0cd6b54b7a14f28552f13f6`. This approximation does not describe any particular press.

## Local subject, people and landmark models

The applications accept document pixels only. There is no command for loading a path or arbitrary model graph. The self-contained HTML stores the five payloads as inert data. The local worker only requests the models needed by the operation. The CLI has the same inference graph and kernels. See `THIRD_PARTY_NOTICES.txt` for licenses.

| Payload | Original | Original SHA-256 | Converted SHA-256 |
| --- | --- | --- | --- |
| objects-model.bin | [NanoDet](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/object_detection_nanodet) · object_detection_nanodet_2022nov.onnx | `4b82da9944b88577175ee23a459dce2e26e6e4be573def65b1055dc2d9720186` | `1514604ae298f2f2e818e5ce2eab295daf12eca6c7344a1c9a7e99186d1fc46b` |
| face-model.bin | [YuNet March 2023](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet) · face_detection_yunet_2023mar.onnx | `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4` | `6085b66d2fce94dbeddcbda461a1f392b87c870a74e5b7f151647a6ea082ce10` |
| people-model.bin | [PP-HumanSeg March 2023](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/human_segmentation_pphumanseg) · human_segmentation_pphumanseg_2023mar.onnx | `552d8a984054e59b5d773d24b9b12022b22046ceb2bbc4c9aaeaceb36a9ddf24` | `0fd75070cef2f89cb32f7677793c67b1c020b4dc49a1f7142fa192e023da59ba` |
| subject-model.bin | [U²-Net small](https://github.com/xuebinqin/U-2-Net) · [u2netp.onnx via rembg](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx) | `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8` | `912901b8fe7afc573515aa6e913bbcaea1d582e982afb61e83ea9aae03327f9a` |
| portrait-model.bin | [MODNet](https://github.com/ZHKKKe/MODNet) · [Xenova ONNX](https://huggingface.co/Xenova/modnet/blob/fa2fa546052fba4c08921230a26cc69a333fca12/onnx/model.onnx), saved as modnet.onnx | `07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9` | `f9b8b30721b822aba876ed97b95fe173de05ba62cf98b4f46e832b85554ff3ee` |

The optional developer build uses ONNX 1.23.2, NumPy, ONNX Runtime 1.32.0 and ziglang 0.14.1. Supply the original, hash-matched ONNX files in `output/segment-models`. The converter rewrites fixed ops, normalizations and channel layout and losslessly compresses byte planes of float32 weights. Compression differences between zlib versions can change the encoded digests. Use an independent CPU reference for verification.

```sh
python scripts/build-selection-models.py output/segment-models
python -m ziglang cc -target wasm32-freestanding -O3 -msimd128 -ffp-contract=off -Wl,--no-entry -Wl,--export=__heap_base -Wl,--max-memory=536870912 -Wl,--strip-all -nostdlib scripts/selection-kernels.c -o assets/selection-kernels.wasm
node tests/selection-models.js
python tests/check-selection-models.py
```

The SIMD binary has no imports and has SHA-256 `3df4e440aa246729f91a4a8e13df61e9b85b43be445b53e0628720e794ecdccf`. The check covers seven tensor shapes and all 23 exposed outputs, including every face scale. Run `tests/browser.subject.js` with the local optional test fixture from `tests/face-fixture.js`, then `python tests/check-subject.py` to check saved coverage independently. These tests do not establish parity with a proprietary detector.

## JPEG

This software is based in part on the work of the Independent JPEG Group.
The engine uses the 8-bit libjpeg API from [libjpeg-turbo 3.2.1](https://github.com/libjpeg-turbo/libjpeg-turbo/releases/tag/3.2.1).
Use the release asset `libjpeg-turbo-3.2.1.tar.gz` (SHA-256 `c27ad72a68da151177929aa969ae773a2da5ac2af9ce946079314fdac8cece7f`), Python 3.13 and ziglang 0.14.1.

```sh
python scripts/build-jpeg.py /path/to/libjpeg-turbo-3.2.1.tar.gz
```

The resulting `assets/jpeg-engine.wasm` is 490093 bytes with SHA-256 `b05aa6cd5b6483ead3f72b5305b944cda7cd8aed6aa244ff26d77f188de778ad`.
The build uses local inputs, a freestanding bridge and no host imports. The bridge handles one image per instance and rejects mismatched dimensions before allocating the output. See `THIRD_PARTY_NOTICES.txt` for the IJG license.
