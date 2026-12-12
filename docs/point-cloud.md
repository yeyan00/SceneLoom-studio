# Point clouds

## Inspect a cloud

Use the project tree to select the cloud you want to edit. Toggle the other layers to check alignment. Overlaying clouds preserves their source offsets; supply data in a common coordinate system. Reference layers share the display budget, but edits apply to the active cloud.

Under **Point cloud rendering**, compare RGB, elevation and classification. Intensity and GPS time require those source attributes. A smaller point budget can improve navigation. For exact coordinates and stored attributes, press **I** with the viewport focused and click a visible point. The number of cached points describes the display, not the whole dataset.

## Correct a classification

1. Pick the target class in the classification panel. Check its ID as well as its name, especially with a custom label set.
2. Draw a rectangle or polygon, or drag the brush. Combine selections to add or remove points. Rotate the view to check for points behind the intended surface.
3. Apply the classification, or delete the selected points. Use **Undo** if the result is too broad. Save the project to keep the edit history.

For a narrow feature, draw a section by clicking the two endpoints of its centerline and a third point to set width. Inspect the 2D profile, adjust the selection there and step the section forward to check adjacent strips. Save named sections to revisit them.

## Processing and export

- **Ground:** In **Extract ground (CSF)**, confirm source units and a class explicitly marked as ground. Choose whether to keep non-ground classes. Compute, review the preview, then apply. Changing the parameters invalidates the preview.
- **Noise:** Review candidates and correct the selection before classifying or removing points. Try a small region before processing a large dataset.
- **Statistics:** Choose the active range, selection or whole cloud. Select a field and bin count, then compute. Click or drag across histogram bins to form a selection, or export the statistics as CSV. Recompute after changing the scope or edits.
- **Point export:** Choose a new destination, range and format. The exporter uses applied edits up to the current undo position, including unsaved changes. Deleted points are omitted. Only attributes available in the Potree copy can be reconstructed. Use a fixed random seed or voxel thinning to reduce output size. Batch export can group by class or successive sections; a width larger than the step produces overlapping slices.
- **Raster:** Choose a numeric field, input classes and cell size in source units. For ground elevation, choose Z and explicitly filter to ground. Preview a tile, then export the GeoTIFF products to a new directory. Empty cells remain NoData. Density is points per square source unit. A projected EPSG code declares the existing coordinates; it does not reproject them. Leave it blank if unknown.
