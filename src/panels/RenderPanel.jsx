import React, { useEffect, useId, useState } from "react";
import { attributeRange, colorRamps, mappedRange, modeAvailable, resolveRenderStyle, rampGradient } from "../../shared/render-style.mjs";

export const modeLabels = { height: "高程", rgb: "RGB 原色", classification: "分类", intensity: "强度", time: "GPS 时间" };
function RangeNumber({ label, value, min, max, onChange, t }) {
  const [draft, setDraft] = useState(String(value));
  const [error, setError] = useState("");
  const errorId = useId();
  useEffect(() => { setDraft(String(value)); setError(""); }, [value]);
  function commit() {
    const next = Number(draft);
    if (!draft.trim() || !Number.isFinite(next)) {
      setError("请输入有效数值");
    } else if ((min !== undefined && next < min) || (max !== undefined && next > max)) {
      setError("最小值不能大于最大值");
    } else {
      setError("");
      onChange(next);
    }
    // Reject invalid drafts without changing either saved bound.
    if (!draft.trim() || !Number.isFinite(next) || (min !== undefined && next < min) || (max !== undefined && next > max))
      setDraft(String(value));
  }
  return <label>{t(label)}<input type="number" step="any" min={min} max={max} aria-label={t(label)} aria-invalid={!!error} aria-describedby={error ? errorId : undefined} value={draft} onChange={(e) => { setDraft(e.target.value); setError(""); }} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />{error && <small className="render-range-error" id={errorId} role="alert">{t(error)}</small>}</label>;
}
export function RenderPanel({ style, metadata, classes, onChange, t }) {
  const current = resolveRenderStyle(style, metadata), channel = current.channels[current.mode];
  const [query, setQuery] = useState("");
  const range = channel && mappedRange(current, metadata, current.mode);
  const source = channel && attributeRange(metadata, current.mode);
  const patch = (value) => onChange({ ...current, ...value });
  const patchChannel = (value) => patch({ channels: { ...current.channels, [current.mode]: { ...channel, ...value } } });
  function setRange(index, value) {
    const next = [...range];
    // Sliders stop at the other bound; never move it implicitly.
    next[index] = index === 0 ? Math.min(value, range[1]) : Math.max(value, range[0]);
    patchChannel({ min: next[0], max: next[1] });
  }
  const hidden = new Set(current.hiddenClasses);
  const filtered = classes.filter((c) => `${c.id} ${c.name} ${(c.aliases || []).join(" ")}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="render-panel">
    <fieldset disabled={!metadata}>
      <section>
        <h3>{t("主着色")}</h3>
        <label>{t("渲染属性")}<select aria-label={t("渲染属性")} value={current.mode} onChange={(e) => patch({ mode: e.target.value })}>
          {Object.entries(modeLabels).map(([id, label]) => <option key={id} value={id} disabled={!modeAvailable(metadata, id)}>{t(label)}{!modeAvailable(metadata, id) ? ` · ${t("属性不可用")}` : ""}</option>)}
        </select></label>
        {channel && <>
          <label>{t("渲染色带")}<select aria-label={t("渲染色带")} value={channel.ramp} onChange={(e) => patchChannel({ ramp: e.target.value })}>{Object.entries(colorRamps).map(([id, ramp]) => <option key={id} value={id}>{t(ramp.label)}</option>)}</select></label>
          <div className="render-ramp" style={{ background: rampGradient(channel) }} />
          <label className="render-check"><input type="checkbox" checked={channel.reverse} onChange={(e) => patchChannel({ reverse: e.target.checked })} />{t("反转色带")}</label>
          <div className="render-range-inputs">
            <RangeNumber key={`${current.mode}-min`} label="着色最小值" value={range[0]} max={range[1]} onChange={(v) => setRange(0, v)} t={t} />
            <RangeNumber key={`${current.mode}-max`} label="着色最大值" value={range[1]} min={range[0]} onChange={(v) => setRange(1, v)} t={t} />
          </div>
          {source && source[1] > source[0] && <div className="render-range-sliders">
            {[0, 1].map((i) => <input key={i} type="range" aria-label={t(i === 0 ? "最小值滑块" : "最大值滑块")} min={source[0]} max={source[1]} step={(source[1] - source[0]) / 1000} value={Math.max(source[0], Math.min(source[1], range[i]))} onChange={(e) => setRange(i, Number(e.target.value))} />)}
          </div>}
          <button onClick={() => patchChannel({ min: null, max: null })}>{t("重置为数据范围")}</button>
          {source && <p className="render-hint">{t("数据范围")}：{source[0]} ～ {source[1]}</p>}
          <p className="render-hint">{t("范围外使用色带端点颜色，点仍然显示。")}</p>
          {current.mode === "height" && <p className="render-hint">{t("高程使用源坐标值与源坐标单位。")}</p>}
          {current.mode === "time" && <p className="render-hint">{t("GPS 原始时间值（秒）；未指定时间基准，不转换为日期。")}</p>}
        </>}
        {(channel || current.mode === "rgb") && <label>Gamma <output>{(channel?.gamma ?? current.rgbGamma).toFixed(2)}</output><input aria-label="Gamma" type="range" min="0.1" max="5" step="0.05" value={channel?.gamma ?? current.rgbGamma} onChange={(e) => channel ? patchChannel({ gamma: Number(e.target.value) }) : patch({ rgbGamma: Number(e.target.value) })} /></label>}
        <label className="render-check"><input type="checkbox" checked={current.legend} onChange={(e) => patch({ legend: e.target.checked })} />{t("显示渲染图例")}</label>
      </section>
      <section>
        <h3>{t("类别显示过滤")}</h3>
        <p className="render-hint">{t("适用于所有着色方式；拾取与编辑仅作用于可见类别。")}</p>
        <input type="search" aria-label={t("搜索显示类别")} placeholder={t("搜索显示类别")} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="render-filter-actions">
          <button onClick={() => patch({ hiddenClasses: [] })}>{t("全部显示")}</button>
          <button onClick={() => patch({ hiddenClasses: Array.from({ length: 256 }, (_, i) => i) })}>{t("全部隐藏")}</button>
          <button onClick={() => patch({ hiddenClasses: Array.from({ length: 256 }, (_, i) => i).filter((i) => !hidden.has(i)) })}>{t("反选")}</button>
        </div>
        <div className="render-class-list">{filtered.map((c) => <div key={c.id}>
          <label title={`${c.id} · ${c.name} ${(c.aliases || []).join(" / ")}`}><input type="checkbox" aria-label={`${t("显示类别")} ${c.id}`} checked={!hidden.has(c.id)} onChange={(e) => patch({ hiddenClasses: e.target.checked ? current.hiddenClasses.filter((id) => id !== c.id) : [...current.hiddenClasses, c.id].sort((a, b) => a - b) })} /><i style={{ background: c.color }} /><span>{c.id} · {c.name}</span></label>
          <button aria-label={`${t("仅显示类别")} ${c.id}`} onClick={() => patch({ hiddenClasses: Array.from({ length: 256 }, (_, i) => i).filter((i) => i !== c.id) })}>{t("仅此类")}</button>
        </div>)}</div>
      </section>
    </fieldset>
  </div>;
}
export function RenderLegend({ style, metadata, classes = [], onClearFilter, t }) {
  const [collapsed, setCollapsed] = useState(false);
  const current = resolveRenderStyle(style, metadata), channel = current.channels[current.mode];
  const hidden = new Set(current.hiddenClasses);
  const visibleClasses = classes.filter((c) => !hidden.has(c.id));
  return <div className={`render-legend${collapsed&&current.legend&&!hidden.size?' compact':''}`} data-testid="render-legend">
    {current.legend && <>
      <button className="legend-toggle" aria-label={t(collapsed?'展开图例':'收起图例')} aria-expanded={!collapsed} onClick={()=>setCollapsed(!collapsed)}><strong>{t(modeLabels[current.mode])}{current.mode === "time" ? ` · ${t("原始秒")}` : ""}</strong><span aria-hidden="true">{collapsed?'+':'−'}</span></button>
      {!collapsed&&<>
      {channel && <><div className="render-ramp" style={{ background: rampGradient(channel) }} /><div className="render-legend-range">{mappedRange(current, metadata, current.mode).map((n, i) => <span key={i}>{n.toLocaleString(undefined, { maximumFractionDigits: 6 })}</span>)}</div><small>Gamma {channel.gamma.toFixed(2)}{channel.reverse ? ` · ${t("反转色带")}` : ""}</small></>}
      {current.mode === "classification" && <><div className="render-class-key">{visibleClasses.slice(0, 10).map((c) => <span key={c.id} title={c.name}><i style={{ background: c.color }} />{c.id} · {c.name}</span>)}</div>{visibleClasses.length > 10 && <small>{t("其余 {0} 类，请在渲染设置中查看", { 0: visibleClasses.length - 10 })}</small>}</>}
      </>}
    </>}
    {hidden.size > 0 && <div className="render-filter-summary"><span>{t("类别过滤已开启")} · {256 - hidden.size}/256</span><small>{t("隐藏类别不参与拾取与编辑")}</small><button onClick={onClearFilter}>{t("清除类别过滤")}</button></div>}
  </div>;
}
