import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Tags, Plus, Pin, ExternalLink, X } from "lucide-react";
import { matchesClass } from "../../shared/label-sets.mjs";

export function ClassificationPanel({
  floating,
  visible,
  onFloat,
  onClose,
  labelSet,
  classes,
  category,
  onCategory,
  query,
  onQuery,
  onLabels,
  t,
}) {
  const [position, setPosition] = useState({
    x: Math.max(8, window.innerWidth - 330),
    y: 150,
  });
  const drag = useRef();
  const clamp = (p) => ({
    x: Math.max(
      8,
      Math.min(
        window.innerWidth - Math.min(300, window.innerWidth - 16) - 8,
        p.x,
      ),
    ),
    y: Math.max(
      8,
      Math.min(
        window.innerHeight -
          Math.min(520, Math.max(160, window.innerHeight - 180)) -
          8,
        p.y,
      ),
    ),
  });
  useEffect(() => {
    const resize = () => setPosition((p) => clamp(p));
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const content = (
    <section
      data-testid="pointcloud-classes"
      className={
        "classification-panel " + (floating ? "classification-floating" : "")
      }
      hidden={!visible}
      role="region"
      aria-label={t("点云分类面板")}
      style={floating ? { left: position.x, top: position.y } : undefined}
    >
      <div
        className="classification-heading"
        onPointerDown={(e) => {
          if (!floating || e.button !== 0 || e.target.closest("button")) return;
          drag.current = {
            x: e.clientX - position.x,
            y: e.clientY - position.y,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
          e.preventDefault();
        }}
        onPointerMove={(e) => {
          if (drag.current)
            setPosition(
              clamp({
                x: e.clientX - drag.current.x,
                y: e.clientY - drag.current.y,
              }),
            );
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <strong>
          <Tags size={15} />
          {t(floating ? "点云分类" : "选择目标类别")}
        </strong>
        <button
          title={t("管理标签集")}
          aria-label={t("管理分类标签集")}
          onClick={onLabels}
        >
          <Plus size={15} />
        </button>
        <button
          title={t(floating ? "停靠分类面板" : "悬浮分类面板")}
          aria-label={t(floating ? "停靠分类面板" : "悬浮分类面板")}
          onClick={() => onFloat(!floating)}
        >
          {floating ? <Pin size={15} /> : <ExternalLink size={15} />}
        </button>
        {floating && (
          <button
            title={t("关闭点云分类面板")}
            aria-label={t("关闭点云分类面板")}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        )}
      </div>
      <button
        className="label-set-summary"
        title={labelSet.name}
        onClick={onLabels}
      >
        <Tags size={13} />
        <span>{labelSet.name}</span>
        <small>v{labelSet.version}</small>
      </button>
      <input
        className="class-search"
        aria-label={t("搜索点云类别")}
        placeholder={t("名称、别名或 ID")}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
      />
      <div className="class-list">
        {classes
          .filter((c) => matchesClass(c, query))
          .map((c) => (
            <button
              key={c.id}
              title={[c.name, ...(c.aliases || [])].join(" / ")}
              disabled={!!c.reserved}
              className={category === c.id ? "active" : ""}
              aria-pressed={category === c.id}
              onClick={() => (c.undefined ? onLabels() : onCategory(c.id))}
            >
              <i style={{ background: c.color }} />
              <span>
                <strong>{c.name}</strong>
                {c.aliases?.length > 0 && <em>{c.aliases.join(" / ")}</em>}
                {c.undefined && <em>{t("未定义")}</em>}
              </span>
              <small>{c.id}</small>
              {category === c.id && <Check size={13} />}
            </button>
          ))}
      </div>
      <div className="panel-foot">
        {t("矩形、多边形和画刷先组合选区，点击应用分类后写入类别。")}
      </div>
    </section>
  );
  return floating ? createPortal(content, document.body) : content;
}
