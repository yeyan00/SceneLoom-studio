# Local 3D Tiles

Choose **Open data** and select `tileset.json` or its containing directory. Keep subdirectories, nested tilesets, textures and tile contents in their original relative locations. The viewer loads the visible branches progressively; allow time for finer detail after moving the camera.

Use **Fit view** to reset framing. Toggle wireframe to inspect geometry, switch to the selection tool and click a mesh. The selection panel shows source and local coordinates. For Earth-centered data, the local view uses east, north and up axes near the tileset origin. Use **Focus selected mesh** to move closer or **Clear mesh selection** to start again.

Use [measurement tools](measurements.md) in the active view. Measurements belong to that tileset. Recheck small features after detailed geometry loads. If a branch is missing, verify the relative paths in the JSON and keep all referenced content under the tileset directory.
