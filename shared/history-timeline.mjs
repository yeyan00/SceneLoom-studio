import { restoreInteraction } from "./interaction-history.mjs";

// Legacy commands precede the durable interaction timeline.
export function historyTimeline(state) {
  const prefix =
    state.cursor - state.past.filter((e) => e.kind === "edit").length;
  const suffix =
    state.operations.length -
    state.cursor -
    state.future.filter((e) => e.kind === "edit").length;
  const events = [
    ...Array.from({ length: prefix }, () => ({ kind: "edit" })),
    ...state.past,
    ...state.future.toReversed(),
    ...Array.from({ length: suffix }, () => ({ kind: "edit" })),
  ];
  let command = 0;
  return {
    position: prefix + state.past.length,
    events: events.map((event) => ({
      event,
      command: event.kind === "edit" ? state.operations[command++] : null,
    })),
  };
}

export function historyEventLabel({ event, command }, t) {
  if (event.kind === "selection") return t(event.label || "调整选区");
  if (command?.type === "classify")
    return t("应用分类：类别 {0}", { 0: command.category });
  if (command?.type === 'classifyPoints') return t('应用 CSF 地面分类');
  if (command?.type === "delete") return t("删除选中点");
  return t("编辑操作");
}

export function savedHistoryPosition(timeline, signature) {
  if (!signature) return null;
  const saved = typeof signature==='string'?JSON.parse(signature):signature;
  const state = {
    ...saved,
    ...restoreInteraction(saved.interaction, saved.operations, saved.cursor),
  };
  const previous = historyTimeline(state);
  if (previous.position > timeline.events.length) return null;
  const selections = new WeakMap(),
    interned = new Map();
  const encode = (selection) => {
    if (!selection) return null;
    if (selections.has(selection)) return selections.get(selection);
    const key = JSON.stringify(
      selection.children
        ? { ...selection, children: selection.children.map(encode) }
        : selection,
    );
    if (!interned.has(key)) interned.set(key, interned.size);
    const id = interned.get(key);
    selections.set(selection, id);
    return id;
  };
  const key = ({ event, command }) =>
    JSON.stringify({
      kind: event.kind,
      label: event.label,
      before: encode(event.before),
      after: encode(event.after),
      beforeInvert: !!event.beforeInvert,
      afterInvert: !!event.afterInvert,
      command,
    });
  // Compare the path to the save point, including selection geometry and exact
  // command targets. A replacement branch must never inherit its save marker.
  for (let i = 0; i < previous.position; i++) {
    if (key(previous.events[i]) !== key(timeline.events[i])) return null;
  }
  return previous.position;
}
