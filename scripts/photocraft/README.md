# PhotoCraft selection and completion

This directory adapts the MIT-licensed [PhotoCraft 0.24.6 algorithms](https://github.com/storytold/photocraft/tree/3d66f4ef4448acd3ff969884df052d4b8cacf2f7/crates/algo/src). Copyright 2026 ArtCraft Team and the PhotoCraft contributors. See [LICENSE-MIT](LICENSE-MIT) and the root third-party notices.

- The segment modules implement rectangle and point GrabCut, GMM, graph cuts, resampling and boundary refinement. Only the colour transform is used from slic.rs. The rectangle budget is 160,000 pixels as in PhotoCraft's smartselect_cmds.rs.
- inpaint, par, poisson, selection/distance (here selection.rs), and the splitmix64 helper in photo_util provide deterministic PatchMatch completion. Adaptations isolate the wasm32 path, omit unrelated tools and upstream test modules, and bind local geometry, interruption, sample and sequential row helpers.
- PhotoSuper's lib.rs owns the bounded transfer buffers and a small straight RGBA sampler. A new Wasm instance is created per job. No native executable, identity assets, fonts, service, model weights or PSD reader from PhotoCraft are included.

Rebuild from the repository root with Rust 1.90.0 and the wasm32-unknown-unknown standard library installed. Run `node scripts/build-photocraft.js`. Set RUSTC if rustc is outside PATH. The script invokes only rustc, downloads nothing, and verifies the absence of host imports. The checked-in module is used by the browser worker and the Node CLI/MCP server.
