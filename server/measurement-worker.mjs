import { parentPort, workerData } from "node:worker_threads";
import { createVolumeGrid } from "../shared/measurements.mjs";
import { scanPotree } from "./potree-reader.mjs";
import { evaluatePointState } from "../shared/edits.mjs";
import { attributeLayout, pointContext } from '../shared/point-attributes.mjs';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {maskReferences} from '../shared/point-masks.mjs';
try {
  const { folder, metadata, measurement, operations } = workerData;
  const grid = createVolumeGrid(
    measurement.points,
    measurement.cellSize,
    measurement.base,
  );
  let currentNode;
  const layout = attributeLayout(metadata);
  let pointLabels = {};
  const scan = await scanPotree(folder, metadata, (x, y, z, c, identity) => {
    if (identity.nodeKey !== currentNode) {
      currentNode = identity.nodeKey;
       pointLabels = {};
       for(const ref of maskReferences(operations)){
         const manifest=JSON.parse(readFileSync(path.join(ref.directory,'mask.json'),'utf8'));
         pointLabels[ref.assetId]=manifest.nodes[currentNode]?new Uint8Array(readFileSync(path.join(ref.directory,currentNode+'.mask'))):new Uint8Array(Math.ceil(identity.count/8));
       }
      for (const op of operations) if (op.type === 'classifyPoints') {
        const ref = op.pointLabels;
        const manifest = JSON.parse(readFileSync(path.join(ref.directory, 'manifest.json'), 'utf8'));
        if (!manifest.nodes[currentNode]) pointLabels[ref.assetId] = new Uint32Array(identity.count);
        else {
          const bytes = readFileSync(path.join(ref.directory, currentNode + '.u32'));
          if (bytes.length !== identity.count * 4) throw new Error('Point-label node count mismatch');
          pointLabels[ref.assetId] = Uint32Array.from({ length: identity.count }, (_, i) => bytes.readUInt32LE(i * 4));
        }
      }
    }
    const point = evaluatePointState(x,y,z,{category:c}, operations, { index: identity.index, pointLabels,
      context: pointContext(identity.buffer,metadata,identity.recordIndex,layout) });
    if (point.deleted || measurement.hiddenClasses?.includes(point.category)) return;
    grid.add(x, y, z);
  });
  parentPort.postMessage({ result: { ...grid.finish(), ...scan } });
} catch (error) {
  parentPort.postMessage({ error: error.message });
}
