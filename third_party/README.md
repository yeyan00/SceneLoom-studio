# Third-party references

## Native Engine

`engine/CMakeLists.txt` downloads SHA-256-pinned nlohmann/json v3.11.3 (MIT) and LASzip tag 3.4.4 (Apache-2.0; upstream CMake declares API 3.5.1). Sources remain under `build/engine/_deps/`, not in `refs/`. Runtime packages carry their license copies. LASzip is dynamically linked for LAS/LAZ writing. These dependencies are distinct from the legacy LASzip shipped with the external PotreeConverter, whose own notices remain in its algorithm package.

Ground classification uses the Apache-2.0 CSF sources pinned in `engine/csf-upstream.json`. The raster writer links libtiff 4.7.1. See `public/licenses/CSF-NOTICE.txt` and the licenses shipped with each algorithm.

## 3D Tiles

3D Tiles rendering uses NASA-AMMOS/3DTilesRendererJS (`3d-tiles-renderer`
0.5.3, Apache-2.0). License: `public/licenses/3D-TILES-RENDERER-LICENSE.txt`.
Draco and Basis decoder artifacts are copied from Three.js 0.180.0 examples;
their upstream license is Apache-2.0. Three.js (MIT) license is included as
`public/licenses/THREE-LICENSE.txt`. Decoder artifacts are served locally under
`public/tiles-decoders`; model samples are downloaded only into test-results.

## Potree

Potree: https://github.com/potree/potree, reference commit
`5636cd471d9eb464969e758be45c44d7613d3859`.

The modular Potree 2 reader follows `src/modules/loader/2.0/OctreeLoader.js`
and `DecoderWorker.js` (22-byte hierarchy records, proxy expansion,
interleaved DEFAULT decoding). `src/pointcloud/edl.js` adapts the EDL
response from `src/materials/shaders/edl.fs` to a Three.js depth texture.
Potree's copyright and BSD license are reproduced in POTREE-LICENSE.txt.
The complete Potree Viewer, its global namespace and bundled Three.js
are not included. Adaptive point sizing and full Potree material parity
remain follow-up work.

See [PotreeConverter build instructions](../docs/potree-converter-build.md) for the upstream revision and changes. Portable releases include the converter and its separate notices.

## PlayCanvas

The embedded GS editor includes SuperSplat 3.7.0, commit
`b89029dd20911fd18905b61de2701094ac390a73` (MIT), PCUI 6.1.4 (MIT),
and splat-transform 3.10.2 (MIT). Source provenance and embedding changes:
`vendor/supersplat/README.md`. License copies are distributed under
`public/licenses/SUPERSPLAT-LICENSE.txt`, `PCUI-LICENSE.txt` and
`SPLAT-TRANSFORM-LICENSE.txt`. The original native editor runs directly in a
shadow tree using WebGPU; no iframe or upstream cloud integration is enabled.

The Gaussian view uses PlayCanvas 2.23.3 (MIT). Its license is distributed in `public/licenses/PLAYCANVAS-LICENSE.txt`.

## Legacy CRN textures

`public/tiles-decoders/crunch/crunch.js` is copied unchanged from the decoder
distributed in `@loaders.gl/textures` 4.5.4. It runs in a dedicated worker to
transcode old CesiumLab `image/crn` images to GPU DXT textures. Distribution
notices: `public/licenses/loaders-gl-textures-LICENSE.txt` and
`public/licenses/crunch-LICENSE.txt` (upstream BinomialLLC/crunch).
