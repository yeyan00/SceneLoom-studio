import { combineSelection } from "../../shared/selection.mjs";
import { useEffect, useRef, useState } from "react";
import { MAX_BRUSH_SAMPLES } from "../../shared/brush.mjs";
export function useBrush({
  active = true,
  datasetId,
  tool,
  setTool,
  runtime,
  color,
  region,
  section,
  onSelect,
  selection,
  combine,
  invert,
  depthSelection,
  onStart,
  onError,
}) {
  const stroke = useRef(null),
    cursor = useRef(null),sectionCursor=useRef(null),activeCursor=useRef(null),
    hover = useRef(false),
    latest = useRef(),
    radiusRef = useRef(24);
  const [radius, setRadius] = useState(24),
    [navigating, setNavigating] = useState(false);
  latest.current = {
    active,
    onSelect,
    selection,
    combine,
    invert,
    depthSelection,
    onStart,
    onError,
    region,
    tool,
  };
  function cancel() {
    const cancelled = !!stroke.current;
    if (stroke.current) {
      stroke.current = null;
      runtime.current?.setPreview(
        latest.current.selection
          ? {
              selection: latest.current.selection,
              invert: latest.current.invert,
              scope: latest.current.region || null,
            }
          : null,
      );
    }
    return cancelled;
  }
  function finish() {
    const value = stroke.current;
    if (!value) return null;
    stroke.current = null;
    try {
      const leaf=strokeSelection(value);
      // Pointer events can arrive before the previous React render commits.
      latest.current.onSelect(previous=>combineSelection(previous,leaf,value.combine));
    } catch (e) {
      latest.current.onError(e);
    }
    return null;
  }
  const strokeSelection = (value) => {
    if(value.sectionView)return {kind:'section',version:1,section:value.section,brush:value.op.selection};
    const result=value.depth?{kind:'intersection',children:[value.op.selection,value.depth]}:value.op.selection;
    return value.section?{kind:'intersection',children:[{kind:'section',version:1,section:value.section},result]}:result;
  };
  useEffect(() => {
    const ignored = (e) =>
      e.target.closest?.("input,textarea,select,[contenteditable=true]") ||
      document.querySelector("[role=dialog]");
    const key = (e) => {
      if (
        e.defaultPrevented ||
        !latest.current.active ||
        ignored(e) ||
        document.querySelector('[role="menu"]') ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      )
        return;
      if (latest.current.tool !== "brush") return;
      if (e.code === "Escape") {
        e.preventDefault();
        if (stroke.current) cancel();
        else setTool("navigate");
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        if (e.repeat) return;
        if (!stroke.current) {
          setNavigating(true);
          runtime.current?.setTool("navigate");
        }
        return;
      }
      if (!hover.current) return;
      const increase = ["Equal", "NumpadAdd", "BracketRight"].includes(e.code),
        decrease = ["Minus", "NumpadSubtract", "BracketLeft"].includes(e.code);
      if (increase || decrease) {
        e.preventDefault();
        resize(radiusRef.current * (increase ? 1.1 : 1 / 1.1));
      }
    };
    const release = (e) => {
      if (e.code === "Space") {
        setNavigating(false);
        if (latest.current.tool === "brush") runtime.current?.setTool("brush");
      }
    };
    const blur = () => {
      cancel();
      setNavigating(false);
      if (latest.current.tool === "brush") runtime.current?.setTool("brush");
    };
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", blur);
    window.addEventListener("resize", cancel);
    const hidden = () => {
      if (document.hidden) blur();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", blur);
      window.removeEventListener("resize", cancel);
      document.removeEventListener("visibilitychange", hidden);
      cancel();
    };
  }, []);
  useEffect(() => {
    cancel();
    setNavigating(false);
  }, [tool, region, section, active, datasetId]);
  useEffect(() => {
    if (tool === "brush")for(const ref of [cursor,sectionCursor])if(ref.current){ref.current.style.width=radius*2+'px';ref.current.style.height=radius*2+'px';}
  }, [radius, tool]);
  function resize(value) {
    const next = Math.max(2, Math.min(256, value));
    radiusRef.current = next;
    setRadius(next);
  }
  function sample(e) {
    const box = e.currentTarget.getBoundingClientRect();
    return [
      Math.max(-512, Math.min(box.width + 512, e.clientX - box.left)),
      Math.max(-512, Math.min(box.height + 512, e.clientY - box.top)),
      radiusRef.current,
    ];
  }
  function append(e) {
    const active = stroke.current;
    if (!active) return;
    const box = e.currentTarget.getBoundingClientRect();
    if (
      box.width !== active.op.selection.viewport[0] ||
      box.height !== active.op.selection.viewport[1]
    ) {
      cancel();
      return;
    }
    const point = sample(e),
      prev = active.op.selection.samples.at(-1);
    if (point.every((v, i) => v === prev[i])) return;
    if (active.op.selection.samples.length >= MAX_BRUSH_SAMPLES) {
      finish();
      latest.current.onError(new Error("单笔画刷过长，请松开后继续涂刷"));
      return;
    }
    active.op = {
      ...active.op,
      selection: {
        ...active.op.selection,
        samples: [...active.op.selection.samples, point],
      },
    };
    try {
      runtime.current.setPreview(
        {
          selection: combineSelection(
            active.base,
            strokeSelection(active),
            active.combine,
          ),
          invert: latest.current.invert,
          scope: active.op.scope,
        },
        active.op,
      );
    } catch (e) {
      cancel();
      latest.current.onError(e);
    }
  }
  return {
    drawing: () => !!stroke.current,
    radius,
    resize,
    navigating,
    cursor,
    sectionCursor,
    color,
    handlers: {
      onPointerEnter: (e) => {
        hover.current = true;
        activeCursor.current=e.currentTarget.dataset.view==='section'?sectionCursor.current:cursor.current;
        if (activeCursor.current) activeCursor.current.style.display = "block";
      },
      onPointerLeave: () => {
        hover.current = false;
        if (activeCursor.current) activeCursor.current.style.display = "none";
      },
      onPointerDown: (e) => {
        if (e.button !== 0 || navigating) return;

        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
        const engine = runtime.current;
        engine.setTool("brush");
        latest.current.onStart();
        const box = e.currentTarget.getBoundingClientRect();
        const op = {
          id: crypto.randomUUID(),
          scope: latest.current.region || null,
          selection: {
            kind: "brush",
            version: 1,
            matrix: engine.selection([], false, e.currentTarget.dataset.view||'main').matrix,
            viewport: [box.width, box.height],
            samples: [sample(e)],
          },
        };
        let depth=null;
        try {
          if(e.currentTarget.dataset.view!=='section')depth=latest.current.depthSelection?.(op.selection.samples[0],op.selection.viewport);
        } catch(error) {
          latest.current.onError(error);
          return;
        }
        stroke.current = {
          op,
          section:engine.section,
          sectionView:e.currentTarget.dataset.view==='section',
          depth,
          base: latest.current.selection,
          combine: e.shiftKey
            ? e.altKey
              ? "intersection"
              : "union"
            : e.altKey
              ? "difference"
              : latest.current.combine,
        };
        engine.cancelActiveBrush = cancel;
        engine.commitActiveBrush = finish;
        e.currentTarget.setPointerCapture(e.pointerId);
        try {
          engine.setPreview(
            {
              selection: combineSelection(
                stroke.current.base,
                strokeSelection(stroke.current),
                stroke.current.combine,
              ),
              invert: latest.current.invert,
              scope: op.scope,
            },
            op,
          );
        } catch (error) {
          cancel();
          latest.current.onError(error);
        }
      },
      onPointerMove: (e) => {
        const p = sample(e);
        if (activeCursor.current) {
          activeCursor.current.style.left = p[0] + "px";
          activeCursor.current.style.top = p[1] + "px";
        }
        if (stroke.current) append(e);
      },
      onPointerUp: (e) => {
        if (e.button === 0 && stroke.current) {
          append(e);
          finish();
        }
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
      onContextMenu: (e) => e.preventDefault(),
      onWheel: (e) => {
        if (stroke.current) e.stopPropagation();
      },
    },
  };
}
