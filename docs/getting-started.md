# Getting started

![Empty SceneLoom Studio workspace](images/01-workspace.png)

## First point-cloud edit

1. Choose **Open data**. Select a LAS/LAZ file and confirm conversion, or select a Potree 2.0 folder containing `metadata.json`, `hierarchy.bin` and `octree.bin`. Wait for conversion to finish in the task panel.
2. Choose **Fit view**. Under **Point cloud rendering**, set **Color mode** to classification. If you opened several clouds, check the active dataset before editing; the other layers provide visual references.
3. In **Point cloud**, select a small rectangle. Check the highlighted points and the target class, then apply the classification. Try **Undo** and **Redo** to compare the result.
4. Choose **Save project**. To use the edited cloud in another application, export a new LAS, LAZ or CSV file.

## Save and reopen

For a converted cloud, the `.sceneloom` folder holds the project entry, a database and a `pointcloud` directory. Derived classifications and masks may also need the `attributes` directory. Keep the folder intact. Reopen `project.sceneloom.json` to resume editing.

A multi-resource `.sceneloom.json` references datasets and their projects. Keep the referenced files and relative paths when moving it. Save individual Gaussian edits as [SSProj](gaussian-splatting.md) before closing. If a resource appears unavailable, check its location and drive before replacing it.

Next: [point-cloud processing](point-cloud.md) · [measurements](measurements.md) · [formats](supported-formats.md).
