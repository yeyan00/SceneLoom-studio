import React, { useState } from "react";
import {
  ChevronRight,
  Cloud,
  Layers3,
  Plus,
  Save,
  Sparkles,
  Eye,EyeOff,
} from "lucide-react";
import { dataTypes } from "../../shared/data-types.mjs";

const icons = { pointcloud: Cloud, gaussian: Sparkles, tiles: Layers3 };

export function ProjectDataTree({
  points,
  sources,
  dataset,
  activeView,
  busy,
  onPoint,
  onSource,
  onAdd,
  onSave,
  t,
  format,
  onVisibility,onReferenceGain,
}) {
  const count = points.length + sources.length;
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const matchesLayer = entry => (entry.name || entry.metadata?.name || '').toLowerCase().includes(query);
  return (
    <div className="project-data-tree" data-testid="project-data-tree">
      <div className="section-caption project-data-heading">
        <strong>{t("项目数据")}</strong>
        <span>{count}</span>
        <button
          disabled={!count || busy}
          title={t("保存多数据项目")}
          aria-label={t("保存多数据项目")}
          onClick={onSave}
        >
          <Save size={14} />
        </button>
        <button
          disabled={busy}
          title={t("添加数据")}
          aria-label={t("添加数据")}
          onClick={() => onAdd("auto")}
        >
          <Plus size={15} />
        </button>
      </div>
      {(count > 1 || search) && <input type="search" className="layer-search" aria-label={t('搜索图层')} placeholder={t('搜索图层')} value={search} onChange={event => setSearch(event.target.value)} />}
      {query && ![...points, ...sources].some(matchesLayer) && <div className="empty-data-type" role="status">{t('未找到匹配的图层')}</div>}
      {dataTypes
        .filter((type) => type.id !== "project")
        .map((type) => {
          const Icon = icons[type.id];
          const layers =
            type.id === "pointcloud"
              ? points
              : sources.filter((source) => source.type === type.id);
          const entries = query ? layers.filter(matchesLayer) : layers;
          if (query && !entries.length) return null;
          return (
            <details className="data-type-group" key={type.id + (query ? '-search' : '')} open>
              <summary>
                <ChevronRight size={13} className="data-group-chevron" />
                <Icon size={15} />
                <strong>{t(type.label)}</strong>
                <span>{entries.length}</span>
              </summary>
              <button
                className="add-type-data"
                disabled={busy}
                title={t("添加{0}", { 0: t(type.label) })}
                aria-label={t("添加{0}", { 0: t(type.label) })}
                onClick={() => onAdd(type.id)}
              >
                <Plus size={14} />
              </button>
              {entries.map((entry) => {
                const point = type.id === "pointcloud";
                const active = point
                  ? activeView === "pointcloud" && dataset?.id === entry.id
                  : activeView === entry.id;
                const name = point ? entry.metadata.name : entry.name;
                return (
                  <div key={entry.id} className="cloud-data-row">
                  {point&&<button className="cloud-eye" disabled={busy||!!entry.unavailable} aria-label={t('显示点云：{0}',{0:name})} aria-pressed={entry.visible!==false} onClick={()=>onVisibility(entry)}>{entry.visible!==false?<Eye size={15}/>:<EyeOff size={15}/>}</button>}
                  <button
                    disabled={busy}
                    className={`asset ${active ? "active" : ""}`}
                    aria-current={active ? "true" : undefined}
                    title={point ? entry.projectPath : entry.path}
                    onClick={() => (point ? onPoint(entry) : onSource(entry))}
                  >
                    <Icon size={17} />
                    <div>
                      <strong>{name}</strong>
                      <small>
                        {entry.unavailable
                          ? t("源数据不可用，点击重试")
                          : point
                            ? `Potree 2.0 · ${t("{0} 点", { 0: format(entry.metadata.points) })}`
                            : entry.encoding || t(type.label)}
                      </small>
                    </div>
                    {active && <i />}
                  </button>
                  {point&&points.length>1&&<label className="reference-gain" title={t('参考亮度')}><input aria-label={t('参考亮度：{0}',{0:name})} type="range" min="0.1" max="1" step="0.05" value={entry.referenceGain??.55} disabled={busy} onChange={e=>onReferenceGain(entry,Number(e.target.value))}/></label>}
                  </div>
                );
              })}
              {!entries.length && (
                <div className="empty-data-type">{t("尚未添加数据")}</div>
              )}
            </details>
          );
        })}
    </div>
  );
}
