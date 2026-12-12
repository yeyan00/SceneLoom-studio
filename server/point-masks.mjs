import {promises as fs} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {digest} from './dataset-identity.mjs';
import {validatePointMask,maskReferences} from '../shared/point-masks.mjs';

const root=ds=>path.join(path.dirname(ds.store.entry),'attributes');
async function regular(file){const stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink())throw Error('Invalid point-mask file');return stat;}
export async function readMask(ds,ref){
  validatePointMask(ref);if(ref.sourceRevision!==ds.revision)throw Error('Point-mask source mismatch');
  const directory=path.join(root(ds),ref.assetId);
  if(path.resolve(await fs.realpath(directory))!==path.resolve(directory))throw Error('Point mask escapes project');
  const file=path.join(directory,'mask.json');await regular(file);const text=await fs.readFile(file);
  if(digest(text)!==ref.manifestHash)throw Error('Point-mask manifest changed');const manifest=JSON.parse(text);
  if(manifest.format!==ref.format||manifest.sourceRevision!==ds.revision||!manifest.nodes||typeof manifest.nodes!=='object'||Array.isArray(manifest.nodes))throw Error('Invalid point-mask manifest');
  for(const [key,node] of Object.entries(manifest.nodes))if(!/^r[0-7]*$/.test(key)||!Number.isSafeInteger(node.count)||node.count<0||node.count>100000000||!/^[a-f\d]{64}$/.test(node.sha256))throw Error('Invalid point-mask node');
  return {directory,manifest};
}
export async function readMaskNode(ds,ref,key,count){
  if(!/^r[0-7]*$/.test(key))throw Error('Invalid point-mask node');const {directory,manifest}=await readMask(ds,ref),node=manifest.nodes[key];
  if(!node)return null;if(count!==undefined&&count!==node.count)throw Error('Point-mask node count mismatch');
  const file=path.join(directory,key+'.mask'),info=await regular(file);if(info.size!==Math.ceil(node.count/8))throw Error('Invalid point-mask size');
  const bytes=await fs.readFile(file);if(digest(bytes)!==node.sha256)throw Error('Point-mask node changed');return bytes;
}
export async function validateMasks(ds,value,allBytes=false){for(const ref of maskReferences(value)){const {manifest}=await readMask(ds,ref);if(allBytes)for(const key of Object.keys(manifest.nodes))await readMaskNode(ds,ref,key);}}
export async function nativeMasks(ds,value){
  const result=structuredClone(value),directories=new Map();await validateMasks(ds,result,true);
  for(const ref of maskReferences(result))directories.set(ref.assetId,(await readMask(ds,ref)).directory);
  const visit=v=>{if(!v||typeof v!=='object')return;if(v.kind==='pointMask'){v.mask.directory=directories.get(v.mask.assetId);return;}for(const child of Object.values(v))visit(child);};visit(result);return result;
}
export async function publishMask(ds,output,nodes,summary){
  await fs.mkdir(root(ds),{recursive:true});const staging=await fs.mkdtemp(path.join(root(ds),'.mask-')),id=randomUUID();
  try{
    const manifest={format:'sceneloom-point-mask-v1',sourceRevision:ds.revision,nodes:{},summary};
    for(const node of nodes){
      if(!/^r[0-7]*$/.test(node.nodeKey)||!Number.isSafeInteger(node.pointCount)||node.pointCount<0||node.pointCount>100000000||manifest.nodes[node.nodeKey])throw Error('Invalid native point-mask node');
      const source=path.join(output,node.nodeKey+'.mask');const info=await regular(source);if(info.size!==Math.ceil(node.pointCount/8))throw Error('Invalid native point-mask size');
      // Stream publication and hashing, including giant source nodes.
      const {createReadStream}=await import('node:fs'),{createHash}=await import('node:crypto');const hash=createHash('sha256');
      for await(const chunk of createReadStream(source))hash.update(chunk);
      await fs.copyFile(source,path.join(staging,node.nodeKey+'.mask'));manifest.nodes[node.nodeKey]={count:node.pointCount,sha256:hash.digest('hex')};
    }
    const text=JSON.stringify(manifest);await fs.writeFile(path.join(staging,'mask.json'),text,{flag:'wx'});await fs.rename(staging,path.join(root(ds),id));
    return {format:manifest.format,sourceRevision:ds.revision,assetId:id,manifestHash:digest(text)};
  }catch(error){await fs.rm(staging,{recursive:true,force:true});throw error;}
}
