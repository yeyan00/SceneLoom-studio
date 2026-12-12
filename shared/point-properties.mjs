import { evaluatePointState } from './edits.mjs';
import { pointContext } from './point-attributes.mjs';

const readers = {
  uint8: ["getUint8", 1], int8: ["getInt8", 1],
  uint16: ["getUint16", 2], int16: ["getInt16", 2],
  uint32: ["getUint32", 4], int32: ["getInt32", 4],
  uint64: ["getBigUint64", 8], int64: ["getBigInt64", 8],
  float: ["getFloat32", 4], float32: ["getFloat32", 4],
  double: ["getFloat64", 8], float64: ["getFloat64", 8],
};

// Read one source record without narrowing GPS time, coordinates or uint32 IDs
// to float32. Only edit evaluation uses the viewer's local float32 coordinates.
export function pointProperties(buffer, metadata, operations, identity = null) {
  const view = new DataView(buffer);
  const attributes = [];
  let offset = 0;
  for (const a of metadata.attributes) {
    const reader = readers[a.type];
    const supported = reader && a.numElements * reader[1] === a.size;
    const value = supported
      ? Array.from({ length: a.numElements }, (_, i) => {
          const v = view[reader[0]](offset + i * reader[1], true);
          return typeof v === "bigint" ? v.toString() : v;
        })
      : Array.from(new Uint8Array(buffer, offset, a.size), v => v.toString(16).padStart(2, "0")).join(" ");
    attributes.push({ name: a.name, type: a.type, value: supported && a.numElements === 1 ? value[0] : value, raw: !supported });
    offset += a.size;
  }
  const source = Object.fromEntries(attributes.map(a => [a.name, a.value]));
  const local = source.position.map((v, i) => Math.fround(v * metadata.scale[i]));
  const coordinates = source.position.map((v, i) => v * metadata.scale[i] + metadata.offset[i]);
  const originalCategory = source.classification ?? 0;
  const { category, deleted } = evaluatePointState(...local,{ category: originalCategory },operations,{ ...identity,context:pointContext(buffer,metadata) });
  return {
    coordinates, local, attributes, category, originalCategory,
    deleted,
  };
}
