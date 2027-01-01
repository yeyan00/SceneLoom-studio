import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Save,
  ExternalLink,
  Pin,
  X,
  LocateFixed,
  History,
} from "lucide-react";
import {
  historyTimeline,
  historyEventLabel,
  savedHistoryPosition,
} from "../../shared/history-timeline.mjs";

const ROW = 36;
export function HistoryPanel({
  history,
  saved,
  datasetId,
  visible,
  layout,
  onLayout,
  onClose,
  onJump,
  t,
}) {
  const timeline = useMemo(
    () => visible?historyTimeline(history):{events:[],position:0},
    [visible,history.operations, history.cursor, history.past, history.future],
  );
  const savedPosition = useMemo(
    () => visible?savedHistoryPosition(timeline, saved):null,
    [visible,timeline, saved],
  );
  const viewport = useRef(null),
    drag = useRef(null),
    follow = useRef(true);
  const [scroll, setScroll] = useState(0),
    [height, setHeight] = useState(360);
  const count = timeline.events.length + 1;
  const clamp = (x, y) => ({
    x: Math.max(
      8,
      Math.min(
        x,
        window.innerWidth - Math.min(340, window.innerWidth - 16) - 8,
      ),
    ),
    y: Math.max(
      8,
      Math.min(
        y,
        window.innerHeight - Math.min(480, window.innerHeight - 16) - 8,
      ),
    ),
  });
  const position = clamp(layout.x ?? window.innerWidth - 370, layout.y ?? 170);
  const locate = () => {
    const el = viewport.current;
    if (!el) return;
    el.scrollTop = Math.max(
      0,
      timeline.position * ROW - el.clientHeight / 2 + ROW / 2,
    );
    setScroll(el.scrollTop);
    follow.current = true;
  };
  useLayoutEffect(() => {
    if (!visible) return;
    const el = viewport.current;
    const observer = new ResizeObserver(() => setHeight(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible, layout.floating]);
  useLayoutEffect(() => {
    if (visible) locate();
  }, [visible, datasetId, layout.floating]);
  useLayoutEffect(() => {
    if (visible && follow.current) locate();
  }, [timeline.position, count]);
  useEffect(() => {
    const resize = () =>
      onLayout((p) => ({
        ...p,
        ...clamp(p.x ?? position.x, p.y ?? position.y),
      }));
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  if (!visible) return null;
  const start = Math.max(0, Math.floor(scroll / ROW) - 5);
  const end = Math.min(count, Math.ceil((scroll + height) / ROW) + 5);
  const content = (
    <section
      className={`history-panel ${layout.floating ? "history-floating" : ""}`}
      aria-label={t("历史记录")}
      style={
        layout.floating ? { left: position.x, top: position.y } : undefined
      }
    >
      <div
        className="history-heading"
        onPointerDown={(e) => {
          if (!layout.floating || e.button !== 0 || e.target.closest("button"))
            return;
          drag.current = {
            x: e.clientX - position.x,
            y: e.clientY - position.y,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
          e.preventDefault();
        }}
        onPointerMove={(e) => {
          if (drag.current)
            onLayout((p) => ({
              ...p,
              ...clamp(e.clientX - drag.current.x, e.clientY - drag.current.y),
            }));
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <strong>
          <History size={15} />
          {t("历史记录")}
        </strong>
        <button
          title={t("回到当前位置")}
          aria-label={t("回到当前位置")}
          onClick={locate}
        >
          <LocateFixed size={15} />
        </button>
        <button
          title={t(layout.floating ? "停靠面板" : "悬浮面板")}
          aria-label={t(layout.floating ? "停靠面板" : "悬浮面板")}
          onClick={() => onLayout((p) => ({ ...p, floating: !p.floating }))}
        >
          {layout.floating ? <Pin size={15} /> : <ExternalLink size={15} />}
        </button>
        <button
          title={t("关闭历史记录")}
          aria-label={t("关闭历史记录")}
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </div>
      <div className="history-summary">
        {t("共 {0} 条操作", { 0: timeline.events.length })}
      </div>
      <div
        className="history-viewport"
        ref={viewport}
        role="list"
        aria-label={t("编辑历史")}
        onScroll={(e) => {
          const el = e.currentTarget;
          setScroll(el.scrollTop);
          follow.current =
            timeline.position * ROW >= el.scrollTop &&
            (timeline.position + 1) * ROW <= el.scrollTop + el.clientHeight;
        }}
      >
        <div style={{ height: count * ROW, position: "relative" }}>
          {Array.from({ length: Math.max(0, end - start) }, (_, offset) => {
            const index = start + offset,
              current = index === timeline.position,
              savedRow = index === savedPosition;
            const label = index
              ? historyEventLabel(timeline.events[index - 1], t)
              : t("初始状态");
            const status = [
              current && t("当前位置"),
              savedRow && t("上次保存的位置"),
              index > timeline.position && t("可重做"),
            ].filter(Boolean);
            return (
              <div
                role="listitem"
                key={index}
                aria-setsize={count}
                aria-posinset={index + 1}
                style={{
                  position: "absolute",
                  top: index * ROW,
                  height: ROW,
                  width: "100%",
                }}
              >
                <button
                  className={`history-event ${current ? "current" : ""} ${index > timeline.position ? "future" : ""}`}
                  data-history-position={index}
                  aria-current={current ? "step" : undefined}
                  title={[label, ...status].join(" · ")}
                  onClick={() => {
                    follow.current = false;
                    onJump(index);
                  }}
                >
                  <span className="history-index">{index}</span>
                  <span className="history-label">{label}</span>
                  <span className="history-markers">
                    {savedRow && (
                      <Save size={14} aria-label={t("上次保存的位置")} />
                    )}
                    {current && <Check size={16} aria-label={t("当前位置")} />}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </div>
      {saved && savedPosition === null && (
        <div className="history-summary">{t("当前历史分支不含保存点")}</div>
      )}
    </section>
  );
  return layout.floating ? createPortal(content, document.body) : content;
}
