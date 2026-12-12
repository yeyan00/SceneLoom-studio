import React, { useEffect, useState } from "react";
import {
  measurementValues,
  sourceMeasurementUnit,
} from "../../shared/measurements.mjs";
import { measurementTools } from "../editor/measurement-tools.jsx";
import { MeasurementExport } from './MeasurementExport.jsx';
export function measurementText(m, unit, t, offset = [0, 0, 0]) {
  const v = measurementValues(m.type, m.points),
    n = (x) => Number(x.toFixed(3)).toLocaleString(),
    u = unit === "raw" ? t("坐标单位") : unit;
  if (m.type === "point")
    return m.points[0]
      .map((x, i) => `${"XYZ"[i]} ${n(x + offset[i])}`)
      .join(" · ");
  if (m.type === "angle") return `${n(v.angle)}°`;
  if (m.type === "volume")
    return m.result
      ? `${t("挖方")} ${n(m.result.cut)} ${u}³ · ${t("填方")} ${n(m.result.fill)} ${u}³ · ${t("净体积")} ${n(m.result.net)} ${u}³`
      : t("尚未计算");
  if (m.type === "area")
    return `${t("水平投影面积")} ${n(v.area)} ${u}² · ${t("空间周长")} ${n(v.perimeter)} ${u}`;
  if (m.type === "height") return `${t("高差")} ${n(v.height)} ${u}`;
  if (m.type === "distance")
    return `${n(v.length)} ${u} · ${t("水平距离")} ${n(v.horizontal)} ${u} · ${t("高差")} ${n(v.height)} ${u}`;
  return `${t("总长度")} ${n(v.length)} ${u} · ${t("分段")} ${v.segments.map(n).join(" / ")} ${u}`;
}
export function MeasurementsPanel({ workspace, setWorkspace, dataset, t, note, exportContext }) {
  const [selected, setSelected] = useState([]);
  useEffect(() => { setSelected([]); }, [dataset?.id]);
  const items = workspace.measurements || [],
    unit =
      workspace.measurementUnit || sourceMeasurementUnit(dataset?.metadata);
  const patch = (id, data) =>
    setWorkspace((prev) => ({
      ...prev,
      measurements: (prev.measurements || []).map((m) =>
        m.id === id ? { ...m, ...data } : m,
      ),
    }));
  return (
    <section className="measurements-panel" aria-label={t("测量结果")}>
      <label>
        {t("源坐标单位")}
        <select
          aria-label={t("源坐标单位")}
          value={unit}
          onChange={(e) =>
            setWorkspace((prev) => ({
              ...prev,
              measurementUnit: e.target.value,
            }))
          }
        >
          <option value="raw">{t("未指定")}</option>
          <option value="m">{t("米")}</option>
          <option value="ft">{t("英尺")}</option>
        </select>
      </label>
      <p>{note || t("单位设置用于标注，不转换坐标。测量结果随点云工程保存。")}</p>
      <MeasurementExport items={items} selected={selected} setSelected={setSelected} workspace={workspace}
        setWorkspace={setWorkspace} dataset={dataset} context={exportContext} unit={unit} t={t} />
      {!items.length && <p>{t("暂无测量结果")}</p>}
      {items.map((m) => (
        <article key={m.id} data-measurement-id={m.id}>
          <label className="measurement-export-select">
            <input type="checkbox" aria-label={t('选择导出') + ' ' + m.name} checked={selected.includes(m.id)}
              onChange={e => setSelected(prev => e.target.checked ? [...prev.filter(id => id !== m.id), m.id] : prev.filter(id => id !== m.id))} />
            {t('选择导出')}
          </label>
          <div>
            <input
              type="checkbox"
              aria-label={t("显示测量") + " " + m.name}
              checked={m.visible}
              onChange={(e) => patch(m.id, { visible: e.target.checked })}
            />
            <input
              aria-label={t("测量名称")}
              maxLength={120}
              value={m.name}
              onChange={(e) => patch(m.id, { name: e.target.value })}
            />
            <button
              onClick={() =>
                setWorkspace((prev) => ({
                  ...prev,
                  measurements: prev.measurements.filter((x) => x.id !== m.id),
                }))
              }
            >
              {t("删除测量")}
            </button>
          </div>
          <small>{t(measurementTools.find((x) => x[0] === m.type)?.[1])}</small>
          <p>{measurementText(m, unit, t, dataset?.metadata.offset)}</p>
          {m.result && (
            <p>
              {t("网格尺寸")} {m.cellSize} · {t("基准高程")}{" "}
              {Number((m.base + (dataset?.metadata.offset[2] || 0)).toFixed(3))}{" "}
              · {t("覆盖率")} {(m.result.coverage * 100).toFixed(1)}%<br />
              {t("按每格最高点计算；空洞不插值，边界按网格中心近似。")}
            </p>
          )}
          {m.result && (
            <p>{t("体积为计算时点云编辑状态的快照；修改点云后需重新测量。")}</p>
          )}
        </article>
      ))}
    </section>
  );
}
