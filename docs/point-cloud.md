# Point clouds

## Inspect a cloud

Press **F8** to hide both side panels and press it again to restore the previous layout. With the navigation tool active, choose **Local orbit** in the main view to zoom toward the cursor and double-click a visible point to set the rotation center. Choose **Scene orbit** to return to the default controls.

Use the project tree to select the cloud you want to edit. Toggle the other layers to check alignment. Overlaying clouds preserves their source offsets; supply data in a common coordinate system. Reference layers share the display budget, but edits apply to the active cloud.

With multiple layers open, use **Search layers** to filter the list by name. Searching keeps the current layer and visibility settings intact.

Under **Point cloud rendering**, compare RGB, elevation and classification. Intensity and GPS time require those source attributes. Click the legend heading to collapse or expand it. **Point budget** defaults to 1,000,000 points. Choose one of seven settings from 200,000 to 3,000,000. Lower the budget for smoother navigation or raise it for more detail. Export still uses the full resolution of the chosen range. For exact coordinates and stored attributes, press **I** with the viewport focused and click a visible point.

## Correct a classification

If you hide the active cloud, show it again before selecting or applying edits. Reference clouds remain view-only. The selection count in the status bar is a preview of displayed points and may differ from the full export count.

1. Pick the target class in the classification panel. Check its ID as well as its name, especially with a custom label set.
2. Draw a rectangle or polygon, or drag the brush. Combine selections to add or remove points. Rotate the view to check for points behind the intended surface.
3. Press **Ctrl+Enter** while the viewport has focus, or click **Apply** beside the target class. You can also delete the selected points. Use **Undo** if the result is too broad. Save the project to keep the edit history.

Click an eye icon to toggle a class. Drag vertically across the icons to show or hide multiple rows, including in filtered search results. **Alt+click** an eye to isolate a class and repeat to restore the previous combination. You can also right-click a row, then use **Restore visibility**. Click a color swatch to change the project palette. The first change to the built-in LAS palette creates a project copy and preserves class IDs and names.

For example, hide ground points, draw a rectangle, then show the ground again for context. The ground stays outside the selection, even when you invert it. The toolbar counts all classes hidden since the selection began. Those exclusions apply to classification, deletion, selection export and selection-based processing, and survive undo, redo and reopening the project. Whole-cloud export still includes every valid point. If all 256 classes are excluded, editing is disabled. To widen the selection, discard it, show the desired classes and select again.

By default, the brush selects through the cloud. To paint one surface in the main view, enable **Limit selection depth** and **Center depth on the first brush point**, then set **Depth thickness** in scene units. Start on a visible point. If the brush misses, zoom in and try again. The depth stays fixed for that stroke. Release the mouse to finish selecting, then apply the classification.

For a narrow feature, draw a section by clicking the two endpoints of its centerline and a third point to set width. Inspect the 2D profile, adjust the selection there and step the section forward to check adjacent strips. Save named sections to revisit them.

## Processing and export

- **Ground:** In **Extract ground (CSF)**, confirm source units and a class explicitly marked as ground. Choose whether to keep non-ground classes. Compute, review the preview, then apply. Changing the parameters invalidates the preview.
- **Noise:** Review candidates and correct the selection before classifying or removing points. Try a small region before processing a large dataset.
- **Statistics:** Choose the active range, selection or whole cloud. Select a field and bin count, then compute. Click or drag across histogram bins to form a selection, or export the statistics as CSV. Recompute after changing the scope or edits.
- **Point export:** Check the dataset name, range, exclusions and thinning in the export summary. A pending selection restricts output only when you choose the selection range. Switching between single-file and batch output clears the destination. The exporter uses applied edits up to the current undo position, including unsaved changes. Deleted points are omitted. Only attributes available in the Potree copy can be reconstructed. LAS and LAZ exports omit CRS metadata, even if the Potree metadata names an EPSG code. Keep the source CRS separately and verify it in the receiving application. Use a fixed random seed or voxel thinning to reduce output size. Batch export can group by class or successive sections; a width larger than the step produces overlapping slices.
- **Raster:** Choose a numeric field, input classes and cell size in source units. For ground elevation, choose Z and explicitly filter to ground. Preview a tile, then export the GeoTIFF products to a new directory. Empty cells remain NoData. Density is points per square source unit. A projected EPSG code declares the existing coordinates; it does not reproject them. Leave it blank if unknown.
