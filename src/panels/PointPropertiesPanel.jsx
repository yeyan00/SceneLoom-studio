import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Info, ExternalLink, Pin, X } from "lucide-react";

export function PointPropertiesPanel({ picked, dataset, runtime, operations, cursor, classes, visible, layout, onLayout, onClose, t }) {
  const [result, setResult] = useState(null), [error, setError] = useState("");
  const drag = useRef();
  useEffect(() => {
    let cancelled = false;
    setResult(null); setError("");
    if (picked?.reference && visible && runtime.current?.dataset?.id === dataset?.id) {
      const engine = runtime.current;
      engine.inspectPoint(picked.reference, operations.slice(0, cursor)).then(value => {
        if (!cancelled) setResult(value);
      }).catch(error => { if (!cancelled) setError(error.message); });
    }
    return () => { cancelled = true; };
  }, [picked, dataset?.id, operations, cursor, visible]);
  const clamp = (x, y) => ({ x: Math.max(8, Math.min(x, innerWidth - Math.min(350, innerWidth - 16) - 8)), y: Math.max(8, Math.min(y, innerHeight - Math.min(500, innerHeight - 16) - 8)) });
  const position = clamp(layout.x ?? innerWidth - 380, layout.y ?? 170);
  useEffect(() => {
    const resize = () => onLayout(p => ({ ...p, ...clamp(p.x ?? innerWidth - 380, p.y ?? 170) }));
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  if (!visible) return null;
  const categoryName = id => classes.find(c => c.id === id)?.name || String(id);
  const valueText = value => Array.isArray(value) ? value.map(valueText).join(", ") : String(value);
  const content = <section className={`point-properties-panel ${layout.floating ? "point-properties-floating" : ""}`} aria-label={t("点属性")} style={layout.floating ? { left: position.x, top: position.y } : undefined}>
    <div className="point-properties-heading" onPointerDown={e => {
      if (!layout.floating || e.button !== 0 || e.target.closest("button")) return;
      drag.current = { x: e.clientX - position.x, y: e.clientY - position.y }; e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault();
    }} onPointerMove={e => { if (drag.current) onLayout(p => ({ ...p, ...clamp(e.clientX - drag.current.x, e.clientY - drag.current.y) })); }} onPointerUp={() => drag.current = null} onPointerCancel={() => drag.current = null}>
      <strong><Info size={15} />{t("点属性")}</strong>
      <button aria-label={t(layout.floating ? "停靠面板" : "悬浮面板")} title={t(layout.floating ? "停靠面板" : "悬浮面板")} onClick={() => onLayout(p => ({ ...p, floating: !p.floating }))}>{layout.floating ? <Pin size={15} /> : <ExternalLink size={15} />}</button>
      <button aria-label={t("关闭点属性")} title={t("关闭点属性")} onClick={onClose}><X size={15} /></button>
    </div>
    <div className="point-properties-body">
      <p className="render-hint">{t("点属性工具（I）：点击可见点查询，不改变选区。")}</p>
      {error ? <p role="alert">{t(error)}</p> : !picked ? <p>{t("尚未查询点，请使用点属性工具点击点云。")}</p> : !picked.reference ? <p role="status">{t("未拾取到点，请靠近可见点重试。")}</p> : !result ? <p>{t("正在读取点属性…")}</p> : <>
        {result.deleted && <p role="status">{t("该点已被删除，撤销删除后可重新显示。")}</p>}
        <h3>{t("当前有效属性")}</h3>
        <dl>{result.coordinates.map((v, i) => <React.Fragment key={i}><dt>{["X", "Y", "Z"][i]}</dt><dd data-testid={`point-coordinate-${i}`}>{String(v)}</dd></React.Fragment>)}
          <dt>{t("类别")}</dt><dd data-testid="point-category">{result.category} · {categoryName(result.category)}</dd>
        </dl>
        {(result.category !== result.originalCategory) && <>
          <h3>{t("编辑前属性")}</h3><dl><dt>{t("类别")}</dt><dd>{result.originalCategory} · {categoryName(result.originalCategory)}</dd></dl>
        </>}
        <h3>{t("源点记录")}</h3>
        <dl className="point-source-attributes">{result.attributes.map(a => <React.Fragment key={a.name}><dt title={a.name}>{a.name}<small>{a.type}{a.raw ? ` · ${t("原始字节")}` : ""}</small></dt><dd title={valueText(a.value)} data-attribute={a.name}>{valueText(a.value)}</dd></React.Fragment>)}</dl>
        <p className="render-hint">{t("坐标使用源数据单位；源点记录保留原始属性值。")}</p>
      </>}
    </div>
  </section>;
  return layout.floating ? createPortal(content, document.body) : content;
}
