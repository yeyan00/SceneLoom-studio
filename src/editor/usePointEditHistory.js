import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  interactionHistoryReducer,
  restrictSelection,
  serializeInteraction,
} from "../../shared/interaction-history.mjs";

export function usePointEditHistory(hiddenClasses, targetHidden = false) {
  const blocked = useRef(targetHidden);
  blocked.current = targetHidden;
  const [state, setState] = useState({
    operations: [],
    cursor: 0,
    selection: null,
    invert: false,
    past: [],
    future: [],
  });
  const current = useRef(state);
  const visibility = useRef(hiddenClasses);
  useLayoutEffect(() => {
    visibility.current=hiddenClasses;
    const next=restrictSelection(current.current,hiddenClasses);
    if (next!==current.current) {
      current.current=next;
      setState(next);
    }
  },[hiddenClasses,state.selection]);
  const dispatch = (action) => {
    current.current = interactionHistoryReducer(current.current, action);
    // A save may finish a stroke and read snapshot() before React renders.
    if (action.type !== 'reset') current.current = restrictSelection(current.current, visibility.current);
    setState(current.current);
  };
  const interaction = useMemo(() => serializeInteraction(state), [state]);
  const excludedClasses = state.selectionFilters?.get(state.selection) || hiddenClasses;
  return {
    ...state,
    excludedClasses,
    targetHidden,
    selectionBlocked: targetHidden || (!!state.selection && excludedClasses?.length === 256),
    isCurrent: () => current.current === state && !blocked.current,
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
      (!blocked.current || value == null) && dispatch({ type: "select", value, label: options.label }),
    setInvert: (value) => dispatch({ type: "invert", value }),
    commit: (command, { clearSelection = false } = {}) => {
      if (blocked.current) throw Error('编辑目标已隐藏，请先显示点云');
      if (command.selection && command.selection === current.current.selection) {
        const excluded = current.current.selectionFilters?.get(command.selection);
        if (excluded?.length) command = { ...command, hiddenClasses: excluded };
      }
      dispatch({ type: "commit", command, clearSelection });
    },
    undo: () => dispatch({ type: "undo" }),
    redo: () => dispatch({ type: "redo" }),
    jump: (position) => dispatch({ type: "jump", position }),
    reset: (operations, cursor, interaction) =>
      dispatch({ type: "reset", operations, cursor, interaction }),
  };
}
