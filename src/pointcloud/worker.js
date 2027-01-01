import {brushMatcher} from '../../shared/brush.mjs';
import { evaluatePointState, palette, selected } from "../../shared/edits.mjs";
import { pointContext, attributeLayout } from '../../shared/point-attributes.mjs';
import { renderAttribute, scalarReader, attributeRange } from "../../shared/render-style.mjs";
export function decode(buffer, metadata, count) {
  const stride = metadata.attributes.reduce((s, a) => s + a.size, 0);
  if (buffer.byteLength !== stride * count)
    throw new Error(
      `点块字节数不匹配：${buffer.byteLength} / ${stride * count}`,
    );
  const view = new DataView(buffer),
    positions = new Float32Array(count * 3),
    rgb = new Float32Array(count * 3),
    categories = new Uint8Array(count);
  const scalars = {};
  for (const mode of ["intensity", "time"]) {
    const attr = renderAttribute(metadata, mode);
    if (scalarReader(attr)) scalars[mode] = new Float32Array(count);
  }
  let offset = 0;
  for (const a of metadata.attributes) {
    const mode = Object.keys(scalars).find((key) => a === renderAttribute(metadata, key));
    const reader = mode && scalarReader(a);
    const origin = mode === "time" ? (attributeRange(metadata, mode)?.[0] ?? 0) : 0;
    for (let i = 0; i < count; i++) {
      const p = i * stride + offset;
      // Subtract the double-precision epoch before narrowing to float.
      if (reader) scalars[mode][i] = view[reader](p, true) - origin;
      if (a.name === "position")
        for (let k = 0; k < 3; k++)
          positions[i * 3 + k] =
            view.getInt32(p + k * 4, true) * metadata.scale[k];
      else if (["rgb", "rgba"].includes(a.name))
        for (let k = 0; k < 3; k++) {
          const v =
            a.elementSize === 2
              ? view.getUint16(p + k * 2, true)
              : view.getUint8(p + k);
          rgb[i * 3 + k] = (v > 255 ? v / 256 : v) / 255;
        }
      else if (a.name === "classification") categories[i] = view.getUint8(p);
    }
    offset += a.size;
  }
  if (!metadata.attributes.some((a) => ["rgb", "rgba"].includes(a.name)))
    rgb.fill(0.7);
  return { positions, rgb, categories, ...scalars };
}
export function edit(
  positions,
  categories,
  operations,
  preview = null,
  base = null,
  classColors = null,
  source = {},
) {
  const colors = new Float32Array(positions.length),
    indices = [],
    highlights = new Uint8Array(categories.length),
    effective = new Uint8Array(categories.length),
    deleted = new Uint8Array(categories.length);
  const lut = palette.map((hex) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255),
  );
  for (const [id, hex] of Object.entries(classColors || {}))
    lut[Number(id)] = [1, 3, 5].map(
      (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
    );
  const sourceKey = JSON.stringify([operations,preview]);
  const needsSource = sourceKey.includes('"predicate"') || sourceKey.includes('"section"');
  for (let i = 0; i < categories.length; i++) {
    const context = needsSource && source.raw ? pointContext(source.raw,source.metadata,i,source.layout) : null;
    const result = evaluatePointState(positions[i*3],positions[i*3+1],positions[i*3+2], {
      category: base?.effective[i] ?? categories[i],
      deleted: !!base?.deleted[i],
    },operations,{ index:i,pointLabels:source.pointLabels,context });
    let color = lut[result.category] || [0.7, 0.5, 0.9];
    colors.set(color, i * 3);
    effective[i] = result.category;
    deleted[i] = Number(result.deleted);
    if (
      preview &&
      !result.deleted &&
      selected(
        positions[i * 3],
        positions[i * 3 + 1],
        positions[i * 3 + 2],
        preview,
        result.category,
        { ...context, category: result.category, deleted: result.deleted,index:i,pointMasks:source.pointLabels },
      )
    )
      highlights[i] = 1;
    if (!result.deleted) indices.push(i);
  }
  return {
    colors,
    indices: new Uint32Array(indices),
    highlights,
    effective,
    deleted,
  };
}
const stateOf = (result) => ({
  effective: result.effective,
  deleted: result.deleted,
});
const cache = new Map();
// Live selection changes only the highlight buffer. Reuse the committed point
// state and test the new swept segments, including the join to the last sample.
export function strokeHighlights(node, preview, strokeId) {
  const state = node.checkpoints.at(-1).state;
  const { selection, ...filter } = preview;
  const { samples, ...projection } = selection;
  const signature = JSON.stringify([strokeId, filter, projection]);
  const old = node.highlight;
  const extend = old?.signature === signature && old.samples.length <= samples.length &&
    old.samples.every((p,i)=>p.every((v,j)=>v===samples[i][j]));
  const highlights = extend ? old.highlights : new Uint8Array(node.categories.length);
  const segment = extend ? {...preview,selection:{...selection,samples:samples.slice(old.samples.length-1)}} : preview;
  const p = node.positions;
  const simple=!preview.invert&&!preview.scope&&!preview.rangeSelection&&!preview.hiddenClasses?.length;
  if(simple){
    const hit=brushMatcher(segment.selection);
    for(let i=0,j=0;i<highlights.length;i++,j+=3){
      if(!highlights[i]&&!state.deleted[i]&&hit(p[j],p[j+1],p[j+2]))highlights[i]=1;
    }
  }else for (let i=0; i<highlights.length; i++) {
    if (state.deleted[i] || (extend && Boolean(highlights[i]) !== Boolean(preview.invert))) continue;
    highlights[i] = Number(selected(p[3*i],p[3*i+1],p[3*i+2],segment,state.effective[i]));
  }
  node.highlight = {signature,samples,highlights};
  return highlights.slice();
}
export function brushPreview(
  node,
  base,
  brush,
  historyKey,
  classColors,
  source = {},
) {
  const previous = node.brush;
  const colorKey = JSON.stringify([
    classColors || {},
  ]);
  const compatible =
    previous?.id === brush.id &&
    previous.colorKey === colorKey &&
    previous.historyKey === historyKey &&
    previous.samples.length <= brush.selection.samples.length &&
    previous.samples.every((p, i) =>
      p.every((v, k) => v === brush.selection.samples[i][k]),
    );
  const start = compatible ? Math.max(0, previous.samples.length - 1) : 0;
  const delta = {
    ...brush,
    selection: {
      ...brush.selection,
      samples: brush.selection.samples.slice(start),
    },
  };
  let live = compatible ? previous : null;
  if (!live) {
    const initial = edit(
        node.positions,
        node.categories,
        [],
        null,
        base,
        classColors,
        source,
      ),
      projectionKey = JSON.stringify([
        brush.selection.matrix,
        brush.selection.viewport,
      ]),
      reusable = node.projection?.key === projectionKey,
      buckets = reusable ? node.projection.buckets : new Map();
    const m = brush.selection.matrix,
      [width, height] = brush.selection.viewport;
    for (let i = 0; !reusable && i < node.categories.length; i++) {
      const x = node.positions[i * 3],
        y = node.positions[i * 3 + 1],
        z = node.positions[i * 3 + 2];
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w <= 0) continue;
      const depth = (m[2] * x + m[6] * y + m[10] * z + m[14]) / w;
      if (depth < -1 || depth > 1) continue;
      const px =
          (((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) * width) / 2,
        py = ((1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * height) / 2;
      const key = Math.floor(px / 64) + "," + Math.floor(py / 64),
        items = buckets.get(key) || [];
      items.push(i);
      buckets.set(key, items);
    }
    node.projection = { key: projectionKey, buckets };
    live = {
      state: stateOf(initial),
      colors: initial.colors,
      indices: initial.indices,
      buckets,
    };
  }
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const [x, y, r] of delta.selection.samples) {
    minX = Math.min(minX, x - r);
    maxX = Math.max(maxX, x + r);
    minY = Math.min(minY, y - r);
    maxY = Math.max(maxY, y + r);
  }
  const hex = classColors?.[brush.category] || palette[brush.category];
  const color = hex ? [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) : [0.7, 0.5, 0.9];
  for (let bx = Math.floor(minX / 64); bx <= Math.floor(maxX / 64); bx++)
    for (let by = Math.floor(minY / 64); by <= Math.floor(maxY / 64); by++) {
      const items = live.buckets.get(bx + "," + by);
      if (!items) continue;
      for (const i of items)
        if (
          !live.state.deleted[i] &&
          live.state.effective[i] !== brush.category &&
          selected(
            node.positions[i * 3],
            node.positions[i * 3 + 1],
            node.positions[i * 3 + 2],
            delta,
            live.state.effective[i],
          )
        ) {
          live.state.effective[i] = brush.category;
          live.colors.set(color, i * 3);
        }
    }
  const result = {
    ...live.state,
    colors: live.colors.slice(),
    indices: live.indices.slice(),
    highlights: new Uint8Array(node.categories.length),
  };
  node.brush = {
    ...live,
    colorKey,
    id: brush.id,
    historyKey,
    samples: brush.selection.samples,
    state: live.state,
    operation: JSON.stringify(brush),
  };
  return result;
}
if (typeof self !== "undefined")
  self.onmessage = ({ data }) => {
    try {
      let result;
      if (data.type === 'forgetScope') {
        for(const key of cache.keys())if(key.startsWith(data.scope))cache.delete(key);
        result={};
      } else if (data.type === "forget") {
        cache.delete(data.key);
        result = {};
      } else if (data.type === "decode") {
        result = decode(data.buffer, data.metadata, data.count);
        cache.set(data.key, {
          positions: result.positions.slice(),
          categories: result.categories.slice(),
          checkpoints: [],
          pointLabels: {},
          raw: data.buffer,
          metadata: data.metadata,
          layout: attributeLayout(data.metadata),
        });
      } else if (data.type === 'highlight') {
        const node = cache.get(data.key);
        if (!node) throw new Error('节点已释放');
        result = {highlights: strokeHighlights(node, data.preview, data.strokeId)};
      } else if (data.type === "update") {
        const node = cache.get(data.key);
        if (!node) throw new Error("节点已释放");
        node.highlight = null;
        Object.assign(node.pointLabels,data.pointLabelDefinitions||{});
        const signatures = data.operations.map(
          (op) => op.id || JSON.stringify(op),
        );
        // Promote an exact completed live stroke rather than evaluating it again on mouse-up.
        if (
          node.brush &&
          data.operations.length &&
          data.operations.at(-1).id === node.brush.id &&
          node.brush.operation === JSON.stringify(data.operations.at(-1)) &&
          node.brush.historyKey === JSON.stringify(signatures.slice(0, -1))
        ) {
          node.checkpoints.push({
            key: JSON.stringify(signatures),
            signatures,
            state: node.brush.state,
          });
        }
        const checkpoint = node.checkpoints
          .filter(
            (item) =>
              item.signatures.length <= signatures.length &&
              item.signatures.every((id, i) => id === signatures[i]),
          )
          .sort((a, b) => b.signatures.length - a.signatures.length)[0];
        result =
          data.brush && checkpoint?.signatures.length === signatures.length
            ? checkpoint.state
            : edit(
                node.positions,
                node.categories,
                checkpoint
                  ? data.operations.slice(checkpoint.signatures.length)
                  : data.operations,
                data.preview,
                checkpoint?.state,
                data.classColors,
                { pointLabels: node.pointLabels, raw: node.raw, metadata: node.metadata, layout: node.layout },
              );
        const key = JSON.stringify(signatures);
        node.checkpoints = node.checkpoints.filter((item) => item.key !== key);
        node.checkpoints.push({
          key,
          signatures,
          state: stateOf(result),
        });
        if (node.checkpoints.length > 8) node.checkpoints.shift();
        if (data.brush)
          result = brushPreview(
            node,
            stateOf(result),
            data.brush,
            key,
            data.classColors,
          );
        else node.brush = null;
        // Send a copy: checkpoint arrays must remain owned by this worker.
        result.effective = result.effective.slice();
        delete result.deleted;
      } else
        result = edit(
          data.positions,
          data.categories,
          data.operations,
          data.preview,
        );
      self.postMessage(
        { id: data.id, result },
        Object.values(result).map((v) => v.buffer),
      );
    } catch (e) {
      self.postMessage({ id: data.id, error: e.message });
    }
  };
