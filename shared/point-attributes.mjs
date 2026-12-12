// Raw source records stay in worker-owned buffers. Decode only requested fields;
// render arrays never determine precise predicates or 64-bit integer comparisons.
const types = {
  uint8: ['getUint8',1], int8: ['getInt8',1], uint16: ['getUint16',2], int16: ['getInt16',2],
  uint32: ['getUint32',4], int32: ['getInt32',4], uint64: ['getBigUint64',8], int64: ['getBigInt64',8],
  float: ['getFloat32',4], float32: ['getFloat32',4], double: ['getFloat64',8], float64: ['getFloat64',8],
};
export function attributeLayout(metadata) {
  let stride = 0; const fields = new Map();
  for (const a of metadata.attributes) { fields.set(a.name, { ...a, offset: stride }); stride += a.size; }
  return { fields, stride };
}
export function pointContext(buffer, metadata, index = 0, layout = attributeLayout(metadata)) {
  const view = new DataView(buffer.buffer || buffer, buffer.byteOffset || 0, buffer.byteLength);
  const source = (name, element = 0) => {
    const a = layout.fields.get(name), type = types[a?.type];
    if (!a || !type || a.size !== type[1] * a.numElements || element < 0 || element >= a.numElements) return undefined;
    const value = view[type[0]](index * layout.stride + a.offset + element * type[1], true);
    return typeof value === 'number' && !Number.isFinite(value) ? undefined : value;
  };
  const local64 = [0,1,2].map(k => source('position', k) * metadata.scale[k]);
  return { source, fieldType: name => layout.fields.get(name)?.type, local64, coordinates: local64.map((v,k) => v + metadata.offset[k]), category: source('classification') ?? 0,
    deleted: false };
}
export function queryFields(metadata) {
  return [
    ...['X','Y','Z'].map((name,k) => ({ id: `coordinate.${name}`, label: name, type: 'double', element: k })),
    { id: 'classification', label: 'classification', type: 'uint8' },
    ...metadata.attributes.filter(a => !['position','classification'].includes(a.name) && types[a.type])
      .flatMap(a => Array.from({ length: a.numElements }, (_,element) => ({ id: a.name, label: a.name + (a.numElements > 1 ? `[${element}]` : ''), type: a.type, element }))),
  ];
}
