# Gaussian splatting

1. Open a Gaussian `.ply` file or a SuperSplat `.ssproj` project. A point-only PLY lacks the Gaussian properties required by this editor.
2. Select its tab and wait for the first frame. Use the embedded SuperSplat tools to select splats with the picker or brush. Press **Delete** to remove the selection and use the editor's undo and redo controls to review edits.
3. For a scale check, open **GS distance and scale calibration** and pick two recognizable points. A scene's units may be arbitrary until calibrated against a known length.
4. Save an **SSProj** to resume editing later. To share a rendered asset, choose the format and **Export GS**. PLY, SPLAT, SOG and SPZ are export options. Keep the editable project alongside the exported asset.

The editor uses WebGPU. If it cannot initialize, update the graphics driver and WebView2, and check hardware acceleration. See [SuperSplat integration](../vendor/supersplat/README.md) for the embedded editor version.
