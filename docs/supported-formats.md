# Supported formats

| Data | Open | Save or export |
| --- | --- | --- |
| Point clouds | LAS, LAZ, uncompressed Potree 2.0 folder or `metadata.json` | LAS, LAZ, CSV; grouped class or section exports |
| Point statistics | Calculated from a cloud | CSV |
| Raster products | Calculated from point attributes | Tiled GeoTIFF / BigTIFF |
| Measurements | Saved in the relevant workspace | JSON, result CSV, vertex CSV and GeoJSON with a supported coordinate reference |
| Gaussian splats | Gaussian PLY, SSProj | SSProj, PLY, SPLAT, SOG, SPZ |
| 3D Tiles | Local tileset JSON or folder, including B3DM and GLB content | View state and measurements |
| SceneLoom projects | `.sceneloom.json` | Project references, database and associated assets |

The Potree reader expects version 2.0 with `DEFAULT` or `UNCOMPRESSED` encoding. Keep `hierarchy.bin` and `octree.bin` next to `metadata.json`. For older `cloud.json` datasets, convert the original LAS or LAZ instead. A Gaussian PLY is distinct from an ordinary point-cloud PLY.

See [point-cloud export](point-cloud.md#processing-and-export) for attribute and coordinate limits.
