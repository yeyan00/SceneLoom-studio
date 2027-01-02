# Getting started

![Empty SceneLoom Studio workspace](images/01-workspace.png)

## First point-cloud edit

1. Choose **Open data** or drop a single project, data file or folder onto the desktop window. Select a LAS/LAZ file and confirm conversion, or select a Potree 2.0 folder containing `metadata.json`, `hierarchy.bin` and `octree.bin`. Wait for conversion to finish in the task panel.
2. Choose **Fit view**. Under **Point cloud rendering**, set **Color mode** to classification. If you opened several clouds, check the active dataset before editing; the other layers provide visual references.
3. In **Point cloud**, select a small rectangle. Check the highlighted points and the target class, then apply the classification. Try **Undo** and **Redo** to compare the result.
4. Choose **Save project**. To use the edited cloud in another application, export a new LAS, LAZ or CSV file.

## Save and reopen

For a converted cloud, the `.sceneloom` folder holds the project entry, a database and a `pointcloud` directory. Derived classifications and masks may also need the `attributes` directory. Keep the folder intact. Reopen `project.sceneloom.json` to resume editing.

Press **Ctrl+S** to save a single cloud directly. With multiple resources, choose a collection path the first time. Saving the collection writes changes to each edited cloud, including inactive clouds, pending selections and undo history. The collection records layer visibility and reference brightness. These files are written separately. If saving stops partway through, keep the window open, check the error and retry after resolving it. A second collection pointing to the same cloud shares its edits.

Use one editing window per project. If another window has already saved or updated recovery data, the stale window will refuse to overwrite it. Keep that window open while you check your edits. Export applied point changes to a new file if needed before reopening. Export does not preserve pending selections or undo history. Older versions lack this safeguard.

A multi-resource `.sceneloom.json` references datasets and their projects. Keep the referenced files and relative paths when moving it. Save individual Gaussian edits as [SSProj](gaussian-splatting.md) before closing. If a resource appears unavailable, check its location and drive before replacing it.

Next: [point-cloud processing](point-cloud.md) · [measurements](measurements.md) · [formats](supported-formats.md).
