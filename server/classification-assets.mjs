import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { digest } from "./dataset-identity.mjs";
import { validatePointClassification } from '../shared/terrain.mjs';
import {validateMasks,nativeMasks} from './point-masks.mjs';

export const assetRoot = (ds) =>
  path.join(path.dirname(ds.store.entry), "attributes");
async function regular(file) {
  const info = await fs.lstat(file);
  if (info.isSymbolicLink() || !info.isFile())
    throw new Error("Invalid point-label asset file");
  return info;
}
export async function readAsset(ds, ref) {
  if (
    !/^[a-f\d-]{36}$/i.test(ref.assetId || "") ||
    ref.sourceRevision !== ds.revision
  )
    throw new Error("Point-label asset source mismatch");
  const directory = path.join(assetRoot(ds), ref.assetId);
  if (path.resolve(await fs.realpath(directory)) !== path.resolve(directory))
    throw new Error("Point-label asset escapes project");
  const file = path.join(directory, "manifest.json");
  await regular(file);
  const bytes = await fs.readFile(file);
  if (digest(bytes) !== ref.manifestHash)
    throw new Error("Point-label asset manifest changed");
  const manifest = JSON.parse(bytes);
  if (
    manifest.sourceRevision !== ds.revision ||
    manifest.labelCount !== ref.labelCount || manifest.format !== 'sceneloom-point-classification-v1' ||
    !manifest.nodes ||
    typeof manifest.nodes !== "object" ||
    Array.isArray(manifest.nodes) ||
    Object.keys(manifest.nodes).some((key) => !/^r[0-7]*$/.test(key))
  )
    throw new Error("Invalid point-label asset manifest");
  for (const node of Object.values(manifest.nodes))
    if (
      !node ||
      !Number.isSafeInteger(node.count) ||
      node.count < 0 ||
      node.count > 100000000 ||
      !/^[a-f\d]{64}$/.test(node.sha256 || "")
    )
      throw new Error("Invalid point-label node manifest");
  return { directory, manifest };
}
export async function readNodeLabels(ds, ref, nodeKey, expectedCount) {
  if (!/^r[0-7]*$/.test(nodeKey)) throw new Error("Invalid point node");
  const { directory, manifest } = await readAsset(ds, ref);
  const node = manifest.nodes[nodeKey];
  if (!node) return null;
  if (
    !Number.isSafeInteger(node.count) ||
    node.count < 0 ||
    node.count > 100000000 ||
    (expectedCount !== undefined && node.count !== expectedCount)
  )
    throw new Error("Point-label node count mismatch");
  const file = path.join(directory, nodeKey + ".u32");
  const info = await regular(file);
  if (info.size !== node.count * 4)
    throw new Error("Point-label node size mismatch");
  const bytes = await fs.readFile(file);
  if (digest(bytes) !== node.sha256)
    throw new Error("Point-label node changed");
  return bytes;
}
export async function validateAssets(ds, operations, allBytes = false) {
  await validateMasks(ds,operations,allBytes);
  const checked = new Set();
  for (const op of operations)
    if (op.type === 'classifyPoints') {
      validatePointClassification(op);
      const ref = op.pointLabels;
      const key = JSON.stringify(ref);
      if (checked.has(key)) continue;
      checked.add(key);
      const { manifest } = await readAsset(ds, ref);
      if (allBytes)
        for (const node of Object.keys(manifest.nodes))
          await readNodeLabels(ds, ref, node);
    }
}
export async function nativeOperations(ds, operations) {
  await validateAssets(ds, operations, true);
  return nativeMasks(ds,await Promise.all(
    operations.map(async (op) =>
      op.type === 'classifyPoints'
        ? {
            ...op,
            pointLabels: {
              ...op.pointLabels,
              directory: (await readAsset(ds, op.pointLabels)).directory,
            },
          }
        : op,
    ),
  ));
}
export async function publishLabels(ds, result, output) {
  if (
    !Number.isInteger(result.instances) ||
    result.instances !== 2 ||
    !Array.isArray(result.nodes)
  )
    throw new Error("Invalid classification result");
  const id = randomUUID();
  await fs.mkdir(assetRoot(ds), { recursive: true });
  const staging = await fs.mkdtemp(path.join(assetRoot(ds), ".partial-"));
  try {
    const nodes = {};
    for (const node of result.nodes) {
      if (
        !/^r[0-7]*$/.test(node.nodeKey) ||
        Object.hasOwn(nodes, node.nodeKey) ||
        !Number.isSafeInteger(node.pointCount) ||
        node.pointCount < 0 ||
        node.pointCount > 100000000 ||
        node.labels !== `nodes/${node.nodeKey}.u32`
      )
        throw new Error("Invalid native point-label node");
      const file = path.join(output, "nodes", node.nodeKey + ".u32");
      await regular(file);
      const bytes = await fs.readFile(file);
      if (bytes.length !== node.pointCount * 4)
        throw new Error("Invalid native point-label size");
      for (let i = 0; i < bytes.length; i += 4)
        if (bytes.readUInt32LE(i) > result.instances)
          throw new Error("Invalid native instance ID");
      await fs.writeFile(path.join(staging, node.nodeKey + ".u32"), bytes, {
        flag: "wx",
      });
      nodes[node.nodeKey] = { count: node.pointCount, sha256: digest(bytes) };
    }
    const manifest = {
      format: 'sceneloom-point-classification-v1',
      sourceRevision: ds.revision,
      labelCount: result.instances,
      nodes,
    };
    const text = JSON.stringify(manifest);
    await fs.writeFile(path.join(staging, "manifest.json"), text, {
      flag: "wx",
    });
    await fs.rename(staging, path.join(assetRoot(ds), id));
    return {
      assetId: id,
      sourceRevision: ds.revision,
      manifestHash: digest(text),
      labelCount: result.instances,
    };
  } catch (error) {
    await fs.rm(staging, { recursive: true, force: true });
    throw error;
  }
}
