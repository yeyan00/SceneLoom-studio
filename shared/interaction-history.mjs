import { historyReducer } from "./history.mjs";
import { validateSelection } from "./selection.mjs";

// Store a graph rather than duplicating every growing compound selection in
// each event. Rehydration preserves shared nodes and chronological event order.
export function serializeInteraction(state) {
  const nodes = [],
    ids = new Map();
  const encode = (selection) => {
    if (!selection) return null;
    if (ids.has(selection)) return ids.get(selection);
    const node = selection.children
      ? { ...selection, children: selection.children.map(encode) }
      : selection;
    const id = nodes.length;
    nodes.push(node);
    ids.set(selection, id);
    return id;
  };
  const event = (value) => ({
    kind: value.kind,
    ...(value.label ? { label: value.label } : {}),
    before: encode(value.before),
    after: encode(value.after),
    beforeInvert: !!value.beforeInvert,
    afterInvert: !!value.afterInvert,
  });
  const selection = encode(state.selection);
  const past = state.past.map(event),
    future = state.future.map(event);
  return { version: 1, nodes, selection, invert: !!state.invert, past, future };
}

export function restoreInteraction(value, operations = [], cursor = 0) {
  if (value === undefined)
    return { selection: null, invert: false, past: [], future: [] };
  const invalid = () => {
    throw new Error("无效的交互历史");
  };
  if (
    !value ||
    value.version !== 1 ||
    !Array.isArray(value.nodes) ||
    value.nodes.length > 100000 ||
    !Array.isArray(value.past) ||
    !Array.isArray(value.future) ||
    value.past.length + value.future.length > 100000 ||
    typeof value.invert !== "boolean"
  )
    invalid();
  const nodes = [];
  const decode = (id) => {
    if (id === null) return null;
    if (!Number.isInteger(id) || id < 0 || id >= nodes.length) invalid();
    return nodes[id];
  };
  for (const node of value.nodes) {
    if (!node || typeof node !== "object") invalid();
    if (
      node.children !== undefined &&
      (!Array.isArray(node.children) ||
        !["union", "difference", "intersection"].includes(node.kind))
    )
      invalid();
    const selection = node.children
      ? { ...node, children: node.children.map(decode) }
      : node;
    validateSelection(selection);
    nodes.push(selection);
  }
  const event = (item) => {
    if (
      !item ||
      !["selection", "edit"].includes(item.kind) ||
      typeof item.beforeInvert !== "boolean" ||
      typeof item.afterInvert !== "boolean" ||
      (item.label !== undefined &&
        (typeof item.label !== "string" || item.label.length > 120))
    )
      invalid();
    const result = {
      ...item,
      before: decode(item.before),
      after: decode(item.after),
    };
    if (
      (!result.before && result.beforeInvert) ||
      (!result.after && result.afterInvert)
    )
      invalid();
    return result;
  };
  const selection = decode(value.selection),
    past = value.past.map(event),
    future = value.future.map(event);
  if (
    (!selection && value.invert) ||
    past.filter((e) => e.kind === "edit").length > cursor ||
    future.filter((e) => e.kind === "edit").length > operations.length - cursor
  )
    invalid();
  let selected = selection,
    inverted = value.invert;
  for (const e of [...past].reverse()) {
    if (e.after !== selected || e.afterInvert !== inverted) invalid();
    selected = e.before;
    inverted = e.beforeInvert;
  }
  selected = selection;
  inverted = value.invert;
  for (const e of [...future].reverse()) {
    if (e.before !== selected || e.beforeInvert !== inverted) invalid();
    selected = e.after;
    inverted = e.afterInvert;
  }
  return { selection, invert: value.invert, past, future };
}

export function validateInteraction(value) {
  restoreInteraction(value.interaction, value.operations, value.cursor);
}

export function interactionHistoryReducer(state, action) {
  if (action.type === "jump") {
    const prefix =
      state.cursor - state.past.filter((e) => e.kind === "edit").length;
    const position = prefix + state.past.length;
    const total =
      position +
      state.future.length +
      state.operations.length -
      state.cursor -
      state.future.filter((e) => e.kind === "edit").length;
    if (
      !Number.isInteger(action.position) ||
      action.position < 0 ||
      action.position > total
    )
      return state;
    if (action.position === position) return state;
    const initial = state.past[0]
      ? { selection: state.past[0].before, invert: state.past[0].beforeInvert }
      : { selection: state.selection, invert: state.invert };
    const tail = state.future[0]
      ? {
          selection: state.future[0].after,
          invert: state.future[0].afterInvert,
        }
      : { selection: state.selection, invert: state.invert };
    const legacy = ({ selection, invert }) => ({
      kind: "edit",
      before: selection,
      after: selection,
      beforeInvert: invert,
      afterInvert: invert,
    });
    const events = [
      ...Array.from({ length: prefix }, () => legacy(initial)),
      ...state.past,
      ...state.future.toReversed(),
      ...Array.from({ length: total - position - state.future.length }, () =>
        legacy(tail),
      ),
    ];
    const past = events.slice(0, action.position);
    const event = past.at(-1);
    return {
      ...state,
      cursor: past.filter((e) => e.kind === "edit").length,
      selection: event ? event.after : initial.selection,
      invert: event ? event.afterInvert : initial.invert,
      past,
      future: events.slice(action.position).reverse(),
    };
  }
  if (action.type === "reset")
    return {
      ...historyReducer(state, action),
      ...restoreInteraction(
        action.interaction,
        action.operations,
        action.cursor,
      ),
    };
  if (action.type === "select" || action.type === "invert") {
    const selection =
      action.type === "invert"
        ? state.selection
        : typeof action.value === "function"
          ? action.value(state.selection)
          : action.value;
    const invert = selection
      ? action.type === "invert"
        ? typeof action.value === "function"
          ? action.value(state.invert)
          : action.value
        : state.invert
      : false;
    if (selection === state.selection && invert === state.invert) return state;
    return {
      ...state,
      operations: state.operations.slice(0, state.cursor),
      selection,
      invert,
      past: [
        ...state.past,
        {
          kind: "selection",
          label:
            action.label ||
            (action.type === "invert"
              ? "反选选区"
              : selection
                ? "调整选区"
                : "清空选区"),
          before: state.selection,
          after: selection,
          beforeInvert: state.invert,
          afterInvert: invert,
        },
      ],
      future: [],
    };
  }
  if (action.type === "commit") {
    const selection = action.clearSelection ? null : state.selection;
    return {
      ...state,
      ...historyReducer(state, action),
      selection,
      invert: action.clearSelection ? false : state.invert,
      past: [
        ...state.past,
        {
          kind: "edit",
          before: state.selection,
          after: selection,
          beforeInvert: state.invert,
          afterInvert: action.clearSelection ? false : state.invert,
        },
      ],
      future: [],
    };
  }
  if (action.type === "undo") {
    if (!state.past.length && !state.cursor) return state;
    const event = state.past.at(-1) || {
      kind: "edit",
      before: state.selection,
      after: state.selection,
      beforeInvert: state.invert,
      afterInvert: state.invert,
    };
    return {
      ...state,
      ...(event.kind === "edit" ? historyReducer(state, action) : {}),
      selection: event.before,
      invert: event.beforeInvert || false,
      past: state.past.slice(0, -1),
      future: [...state.future, event],
    };
  }
  if (action.type === "redo") {
    if (!state.future.length && state.cursor === state.operations.length)
      return state;
    const event = state.future.at(-1) || {
      kind: "edit",
      before: state.selection,
      after: state.selection,
      beforeInvert: state.invert,
      afterInvert: state.invert,
    };
    return {
      ...state,
      ...(event.kind === "edit" ? historyReducer(state, action) : {}),
      selection: event.after,
      invert: event.afterInvert || false,
      past: [...state.past, event],
      future: state.future.slice(0, -1),
    };
  }
  return state;
}
