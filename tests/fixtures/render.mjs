import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
export async function createRenderFixture(folder) {
  await mkdir(folder, { recursive: true });
  const count = 6400, stride = 29, points = Buffer.alloc(count * stride);
  for (let i = 0; i < count; i++) {
    const x = i % 80, y = Math.floor(i / 80), p = i * stride;
    points.writeInt32LE(x * 100, p); points.writeInt32LE(y * 100, p + 4);
    points.writeInt32LE(Math.round(1000 + 500 * Math.sin(x / 12) * Math.cos(y / 14)), p + 8);
    points[p + 12] = i % 2 ? 5 : 2;
    points.writeUInt16LE(Math.round(x / 79 * 65280), p + 13);
    points.writeUInt16LE(Math.round(y / 79 * 65280), p + 15);
    points.writeUInt16LE(32768, p + 17);
    points.writeUInt16LE(Math.round(y / 79 * 65535), p + 19);
    points.writeDoubleLE(1e9 + x * .01, p + 21);
  }
  const hierarchy = Buffer.alloc(22); hierarchy[0] = 1;
  hierarchy.writeUInt32LE(count, 2); hierarchy.writeBigUInt64LE(BigInt(points.length), 14);
  const metadata = { version: "2.0", encoding: "UNCOMPRESSED", name: "Render attributes", points: count,
    offset: [1000000,2000000,100], scale: [.01,.01,.01], spacing: 1,
    boundingBox: { min: [1000000,2000000,100], max: [1000080,2000080,120] },
    hierarchy: { firstChunkSize: 22, stepSize: 4, depth: 0 },
    attributes: [
      { name: "position", size: 12, numElements: 3, elementSize: 4, type: "int32", min: [1000000,2000000,105], max: [1000079,2000079,115] },
      { name: "classification", size: 1, numElements: 1, elementSize: 1, type: "uint8", min: [2], max: [5] },
      { name: "rgb", size: 6, numElements: 3, elementSize: 2, type: "uint16" },
      { name: "intensity", size: 2, numElements: 1, elementSize: 2, type: "uint16", min: [0], max: [65535] },
      { name: "gps-time", size: 8, numElements: 1, elementSize: 8, type: "double", min: [1e9], max: [1e9+.79] },
    ] };
  await writeFile(path.join(folder, "metadata.json"), JSON.stringify(metadata));
  await writeFile(path.join(folder, "octree.bin"), points);
  await writeFile(path.join(folder, "hierarchy.bin"), hierarchy);
  return folder;
}
