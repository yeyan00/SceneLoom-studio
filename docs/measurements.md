# Measurements

Select a point cloud or 3D Tiles view and choose a measurement tool. Click the surface to place vertices. For a polyline or polygon, use **Backspace** to remove the last vertex and **Enter** to finish. Use **Esc** to cancel an unfinished measurement.

| Tool | Interpretation |
| --- | --- |
| Coordinates | Source position of the picked point. |
| Distance / height | Straight-line 3D distance or signed change in Z between two points. |
| Angle / polyline | Angle at the middle vertex or sum of segment lengths. |
| Area | Polygon area projected onto the horizontal plane. |
| Point-cloud volume | A grid of the highest included points inside a polygon, compared with a reference elevation. |

For volume, set the cell size and base elevation, then compute. The scan includes points outside the display cache. Check the reported gaps: empty cells lack a surface sample. A finer grid can increase both the number of gaps and memory use. Review the input classes and rerun after relevant edits.

Rename results in the measurements panel and save the project. Export **JSON** for full records, **CSV** for a table, or vertex CSV for individual coordinates. For **GeoJSON**, specify a valid source coordinate reference so horizontal coordinates can be transformed to longitude and latitude. With unknown coordinates, use JSON or CSV. Check source units before interpreting distances as meters.
