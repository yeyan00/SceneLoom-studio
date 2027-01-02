# SceneLoom Studio

English · [简体中文](README.zh-CN.md) · [Windows x64 download](https://github.com/yeyan00/SceneLoom-studio/releases/latest) · [Getting started](docs/getting-started.md)

SceneLoom Studio is a local desktop workspace for editing large point clouds, working with 3D Gaussian splats and exploring 3D Tiles. Open local files, inspect a cross-section, correct classifications and export a new dataset while keeping the original intact.

![SceneLoom Studio displaying a synthetic point cloud in RGB](docs/images/02-synthetic-rgb.png)

## What's new in v0.1.4

- **Safer edits.** Hiding the active cloud pauses selection and classification. Show it again to continue. A stale window can no longer overwrite newer point edits or discard a newer recovery record.
- **Save a collection with Ctrl+S.** Save layer visibility, reference brightness and changes to all edited clouds, including pending selections. See [Save and reopen](docs/getting-started.md#save-and-reopen) for conflict handling.
- **Navigate and export.** Drop one project, file or folder into the desktop window. Press **F8** to hide or restore the side panels. In **Local orbit**, double-click a visible point to center rotation. The export dialog shows the dataset, scope and excluded class count.

## Run the portable app

1. Download `SceneLoom-Studio-0.1.4-win-x64.zip` and its SHA-256 file from [Releases](https://github.com/yeyan00/SceneLoom-studio/releases/tag/v0.1.4).
2. [Verify and extract](docs/installation.md) the entire archive to a writable folder. Start `SceneLoom.exe`. The app uses Microsoft Edge WebView2.
3. Choose English or 简体中文, then **Open data**. Try a LAS/LAZ file or an existing Potree 2.0 folder. The first LAS/LAZ import creates an indexed copy.

## Workflows

| Task | What you can do |
| --- | --- |
| [Inspect and edit point clouds](docs/point-cloud.md) | Overlay clouds, inspect source attributes, combine rectangular, polygon and brush selections, edit in 2D sections and undo or redo changes. |
| [Process and export](docs/point-cloud.md#processing-and-export) | Classify ground with CSF, review noise candidates, select histogram ranges, thin points, batch export by class or section, and create GeoTIFF rasters. |
| [Measure](docs/measurements.md) | Inspect coordinates, distance, height, angle, length, area and point-cloud volume. Export results and vertices. |
| [Edit Gaussian splats](docs/gaussian-splatting.md) | Use the embedded SuperSplat editor, save SSProj files and export splats. |
| [Explore 3D Tiles](docs/3d-tiles.md) | Navigate local tilesets, inspect meshes and measure surfaces. |
| [Manage projects](docs/getting-started.md#save-and-reopen) | Save point edits and measurements, reopen a workspace and keep related resources together. |

![The same generated terrain colored by classification](docs/images/03-synthetic-classification.png)

Both screenshots show the same generated dataset. See [supported formats](docs/supported-formats.md) for input requirements and export limits.

## Build and test

The application combines React and Three.js with a local Node.js service, C++ processing tools and a Tauri desktop shell. See [Building from source](docs/building.md) for prerequisites, converter setup, tests and packaging. [Third-party notices](third_party/README.md) document the embedded components and their licenses.
