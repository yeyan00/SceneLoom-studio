import { validateRegion, validateSelection } from './selection.mjs';
import { validateClassFilter } from './render-style.mjs';

export function activePointScope(workspace, wholeCloud = false) {
  return {
    scope: wholeCloud ? null : workspace.region || null,
    rangeSelection: !wholeCloud && workspace.section ? { kind: 'section', version: 1, section: workspace.section } : null,
  };
}
export function validatePointQuery(query) {
  if (!query || query.version !== 1 || typeof query.invert !== 'boolean' ||
      (query.invert && !query.selection)) throw new Error('无效的范围查询');
  if (query.scope) validateRegion(query.scope);
  if (query.selection) validateSelection(query.selection);
  if (query.rangeSelection) validateSelection(query.rangeSelection);
  validateClassFilter(query.hiddenClasses || []);
}
