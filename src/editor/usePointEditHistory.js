import { useMemo, useRef, useState } from "react";
import {
  interactionHistoryReducer,
  serializeInteraction,
} from "../../shared/interaction-history.mjs";

export function usePointEditHistory() {
  const [state, setState] = useState({
    operations: [],
    cursor: 0,
    selection: null,
    invert: false,
    past: [],
    future: [],
  });
  const current = useRef(state);
  const dispatch = (action) => {
    current.current = interactionHistoryReducer(current.current, action);
    setState(current.current);
  };
  const interaction = useMemo(() => serializeInteraction(state), [state]);
  return {
    ...state,
    interaction,
    snapshot: () => ({
      operations: current.current.operations,
      cursor: current.current.cursor,
      interaction: current.current===state?interaction:serializeInteraction(current.current),
    }),
    eventLabel: (direction, t) => {
      const event = (direction === "undo" ? state.past : state.future).at(-1);
      if (event?.kind === "selection") return t(event.label || "调整选区");
      const command =
        state.operations[
          direction === "undo" ? state.cursor - 1 : state.cursor
        ];
      if (command?.type === "classify")
        return t("应用分类：类别 {0}", { 0: command.category });
      if (command?.type === "delete") return t("删除选中点");
      if (command?.type === 'classifyPoints') return t('应用 CSF 地面分类');
      return t("编辑操作");
    },
    canUndo: state.past.length > 0 || state.cursor > 0,
    canRedo: state.future.length > 0 || state.cursor < state.operations.length,
    setSelection: (value, options = {}) =>
      dispatch({ type: "select", value, label: options.label }),
    setInvert: (value) => dispatch({ type: "invert", value }),
    commit: (command, { clearSelection = false } = {}) =>
      dispatch({ type: "commit", command, clearSelection }),
    undo: () => dispatch({ type: "undo" }),
    redo: () => dispatch({ type: "redo" }),
    jump: (position) => dispatch({ type: "jump", position }),
    reset: (operations, cursor, interaction) =>
      dispatch({ type: "reset", operations, cursor, interaction }),
  };
}
