export function historyReducer(state, action) {
  switch (action.type) {
    case "reset":
      return {
        operations: action.operations || [],
        cursor: action.cursor || 0,
      };
    case "commit":
      return {
        operations: [
          ...state.operations.slice(0, state.cursor),
          structuredClone(action.command),
        ],
        cursor: state.cursor + 1,
      };
    case "undo":
      return { ...state, cursor: Math.max(0, state.cursor - 1) };
    case "redo":
      return {
        ...state,
        cursor: Math.min(state.operations.length, state.cursor + 1),
      };
    default:
      return state;
  }
}
export function editSignature({
  operations,
  cursor,
  classes,
  labelSet,
  workspace,
  interaction,
}) {
  return JSON.stringify({
    operations: interaction ? operations : operations.slice(0, cursor),
    ...(interaction ? { cursor, interaction } : {}),
    classes,
    ...(labelSet ? { labelSet } : {}),
    region: workspace?.region || null,
    ...(workspace?.section ? {section:workspace.section} : {}),
    ...(workspace?.sectionStep!==undefined ? {sectionStep:workspace.sectionStep} : {}),
    ...(workspace?.namedSections ? {namedSections:workspace.namedSections} : {}),
    measurements: workspace?.measurements || [],
    measurementUnit: workspace?.measurementUnit || "raw",
    ...(workspace?.measurementCrs !== undefined ? { measurementCrs: workspace.measurementCrs } : {}),
    ...(workspace?.renderStyle ? { renderStyle: workspace.renderStyle } : {}),
  });
}
