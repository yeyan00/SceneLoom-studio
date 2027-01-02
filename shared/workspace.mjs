import { validateRegion } from "./selection.mjs";
import { validateMeasurement, validateMeasurementCrs } from "./measurements.mjs";
import { validateRenderStyle } from "./render-style.mjs";
import { validateSection,validateNamedSections } from './sections.mjs';
export function validateWorkspace(workspace) {
  if (workspace === undefined) return;
  if (!workspace || typeof workspace !== "object" || Array.isArray(workspace))
    throw new Error("无效的视图状态");
  if(workspace.navigationMode!==undefined&&!['orbit','local'].includes(workspace.navigationMode))throw Error('无效的浏览模式');
  if (workspace.region) validateRegion(workspace.region);
  if (workspace.section) validateSection(workspace.section);
  if(workspace.namedSections!==undefined)validateNamedSections(workspace.namedSections);
  if(workspace.sectionStep!==undefined&&(!Number.isFinite(workspace.sectionStep)||workspace.sectionStep<=0))throw Error('无效的剖面步长');
  if (workspace.region && workspace.section) throw new Error('局部区域与剖面不能同时激活');
  if (workspace.measurementCrs !== undefined) validateMeasurementCrs(workspace.measurementCrs);
  if (workspace.renderStyle !== undefined) validateRenderStyle(workspace.renderStyle);
  if (
    workspace.measurementUnit !== undefined &&
    !["raw", "m", "ft"].includes(workspace.measurementUnit)
  )
    throw new Error("无效的测量单位");
  if (workspace.measurements !== undefined) {
    if (
      !Array.isArray(workspace.measurements) ||
      workspace.measurements.length > 1000
    )
      throw new Error("无效的测量数据");
    workspace.measurements.forEach(validateMeasurement);
    if (
      new Set(workspace.measurements.map((m) => m.id)).size !==
      workspace.measurements.length
    )
      throw new Error("测量编号重复");
  }
  const roles = ["main", "top", "front", "side", 'section'];
  if (workspace.maximized != null && !roles.includes(workspace.maximized))
    throw new Error("无效的视图状态");
  if (workspace.single !== undefined && typeof workspace.single !== "boolean")
    throw new Error("无效的视图状态");
  if (workspace.cameras) {
    if (
      typeof workspace.cameras !== "object" ||
      Array.isArray(workspace.cameras) ||
      Object.keys(workspace.cameras).some((key) => !roles.includes(key))
    )
      throw new Error("无效的视图状态");
    for (const state of Object.values(workspace.cameras)) {
      if (
        !state ||
        ![state.position, state.target, state.up].every(
          (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite),
        ) ||
        !(state.zoom > 0 && state.zoom < 1e8) ||
        typeof state.locked !== "boolean" ||
        (state.height != null &&
          !(state.height > 0 && Number.isFinite(state.height)))
      )
        throw new Error("无效的视图状态");
    }
  }
}
