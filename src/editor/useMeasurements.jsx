import React, { useEffect, useRef, useState } from "react";
import {
  minimumPoints,
  measurementValues,
  sourceMeasurementUnit,
} from "../../shared/measurements.mjs";
import { measurementTools } from "./measurement-tools.jsx";
import { measurementText } from "../panels/MeasurementsPanel.jsx";

export function useMeasurements({
  tool,
  runtime,
  dataset,
  workspace,
  setWorkspace,
  operations,
  onError,
  onResults,
  t,
  active,
}) {
  const [points, setPoints] = useState([]),
    [hover, setHover] = useState(null),
    [base, setBase] = useState(dataset.metadata.offset[2]),
    [cellSize, setCellSize] = useState(1),
    [calculating, setCalculating] = useState(false);
  const controller = useRef(),
    draft = useRef([]),
    version = useRef(0),
    hoverAt = useRef(0),
    busy = useRef(false);
  const type = tool.startsWith("measure-") ? tool.slice(8) : null;
  const update = (p) => {
    draft.current = p;
    setPoints(p);
  };
  const cancel = () => {
    version.current++;
    controller.current?.abort();
    busy.current = false;
    setCalculating(false);
    update([]);
    setHover(null);
  };
  useEffect(() => {
    cancel();
    return () => {
      version.current++;
      controller.current?.abort();
    };
  }, [tool, dataset.id, active]);
  async function finish(input = draft.current) {
    if (!active || !type || busy.current || input.length < minimumPoints[type]) return;
    const token = version.current;
    try {
      measurementValues(type, input);
      const m = {
        id: crypto.randomUUID(),
        type,
        name: `${t(measurementTools.find((x) => x[0] === type)[1])} ${(workspace.measurements || []).length + 1}`,
        visible: true,
        points: input.map((p) => [...p]),
      };
      if (type === "volume") {
        Object.assign(m, runtime.current?.editFilter());
        m.base = Number(base) - dataset.metadata.offset[2];
        m.cellSize = Number(cellSize);
        if (!Number.isFinite(m.base) || !(m.cellSize > 0))
          throw new Error(t("无效的体积参数"));
        controller.current = new AbortController();
        busy.current = true;
        setCalculating(true);
        const response = await fetch(
          `/api/datasets/${dataset.id}/measure-volume`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.current.signal,
            body: JSON.stringify({
              measurement: m,
              operations,
              sourceRevision: dataset.revision,
            }),
          },
        );
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        m.result = data.result;
      }
      if (token !== version.current) return;
      setWorkspace((prev) => ({
        ...prev,
        measurements: [...(prev.measurements || []), m],
      }));
      update([]);
      setHover(null);
      onResults();
    } catch (error) {
      if (error.name !== "AbortError" && token === version.current)
        onError(error);
    } finally {
      if (token === version.current) {
        busy.current = false;
        setCalculating(false);
      }
    }
  }
  function down(ndc, id, event) {
    if (!active || !type || calculating || event.detail > 1) return;
    const p = runtime.current?.pickMeasurement(ndc, id);
    if (!p) {
      onError(new Error(t("未拾取到点，请靠近可见点后重试")));
      return;
    }
    const previous = draft.current;
    if (
      previous.length &&
      Math.hypot(...p.map((v, i) => v - previous.at(-1)[i])) < 1e-8
    )
      return;
    const next = [...previous, p];
    update(next);
    if (
      ["point", "distance", "height", "angle"].includes(type) &&
      next.length === minimumPoints[type]
    )
      finish(next);
  }
  return {
    type,
    points,
    hover,
    base,
    setBase,
    cellSize,
    setCellSize,
    calculating,
    cancel,
    finish,
    down,
    move: (p, id) => {
      if (
        type &&
        draft.current.length &&
        !busy.current &&
        performance.now() - hoverAt.current > 60
      ) {
        hoverAt.current = performance.now();
        setHover(runtime.current?.pickMeasurement(p, id));
      }
    },
    back: () => {
      if (!calculating) update(draft.current.slice(0, -1));
    },
    overlay: (id) =>
      active && (
        <MeasurementOverlay
          key={id}
          id={id}
          runtime={runtime}
          measurements={workspace.measurements || []}
          draft={
            type && points.length
              ? {
                  id: "draft",
                  type,
                  points,
                  visible: true,
                  name: t("正在测量"),
                }
              : null
          }
          hover={hover}
          unit={
            workspace.measurementUnit || sourceMeasurementUnit(dataset.metadata)
          }
          t={t}
        />
      ),
  };
}
export function MeasurementOverlay({
  id,
  runtime,
  measurements,
  draft,
  hover,
  unit,
  t,
}) {
  const [shapes, setShapes] = useState([]);
  useEffect(() => {
    if (!measurements.some((m) => m.visible) && !draft) {
      setShapes([]);
      return;
    }
    let frame,
      last = 0;
    const draw = (now) => {
      if (now - last > 50) {
        last = now;
        const list = [
          ...measurements.filter((m) => m.visible),
          ...(draft ? [draft] : []),
        ];
        const occupied = [];
        const element = runtime.current?.views.find(
          (v) => v.id === id,
        )?.element;
        const width = element?.clientWidth || 0,
          height = element?.clientHeight || 0;
        setShapes(
          list.map((m) => {
            let source = m.points;
            if (m === draft && hover) source = [...source, hover];
            const p = source.map((point) =>
              runtime.current?.projectMeasurement(point, id),
            );
            let heightGuide = null, rightAngle = null;
            if (m.type === "height" && source.length === 2 && p.every(Boolean)) {
              const [a, b] = source;
              const corner = [a[0], a[1], b[2]];
              const c = runtime.current?.projectMeasurement(corner, id);
              if (c) {
                const lengths = p.map((v) => Math.hypot(v[0] - c[0], v[1] - c[1]));
                const directLength = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
                const area = Math.abs((p[0][0] - c[0]) * (p[1][1] - c[1]) - (p[0][1] - c[1]) * (p[1][0] - c[0]));
                // Skip degenerate/edge-on guides, rather than drawing dashes over the real segment.
                if (lengths.every((n) => n > 1) && area / Math.max(directLength, 1) > 1) {
                  heightGuide = [p[0], c, p[1]];
                  const fractions = lengths.map((n) => Math.min(.2, 8 / n));
                  const u = a.map((v, k) => (v - corner[k]) * fractions[0]);
                  const v = b.map((value, k) => (value - corner[k]) * fractions[1]);
                  // Construct in world space: perspective views need not show a screen-space 90° angle.
                  rightAngle = [u, u.map((value, k) => value + v[k]), v].map((delta) =>
                    runtime.current?.projectMeasurement(corner.map((value, k) => value + delta[k]), id),
                  );
                }
              }
            }
            let label = m.name;
            try {
              if (m !== draft)
                label +=
                  ": " +
                  measurementText(
                    m,
                    unit,
                    t,
                    runtime.current?.metadata.offset,
                  ).split(" · ")[0];
            } catch {}
            const first = p.find(Boolean);
            const labelWidth = Math.min(
              Math.max(80, width - 16),
              [...label].reduce(
                (n, c) => n + (c.charCodeAt(0) > 255 ? 12 : 7),
                8,
              ),
            );
            let x = first
              ? Math.max(8, Math.min(width - labelWidth - 8, first[0] + 10))
              : 0;
            let y = first
              ? Math.max(48, Math.min(height - 12, first[1] - 12))
              : 0;
            for (let attempt = 0; attempt < 40; attempt++) {
              if (
                !occupied.some(
                  (b) =>
                    x < b.x + b.width &&
                    x + labelWidth > b.x &&
                    Math.abs(y - b.y) < 20,
                )
              )
                break;
              y += 22;
              if (y > height - 12) y = 48;
            }
            occupied.push({ x, y, width: labelWidth });
            return { m, p, heightGuide, rightAngle, label, x, y, labelWidth };
          }),
        );
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [id, runtime, measurements, draft, hover, unit, t]);
  return (
    <svg className="measurement-overlay" aria-hidden="true">
      {shapes.map(({ m, p, heightGuide, rightAngle, label, x, y, labelWidth }) => {
        const first = p.find(Boolean);
        if (!first) return null;
        return (
          <g key={m.id} data-measurement-type={m.type} data-measurement-draft={m.id === draft?.id ? "true" : undefined}>
            {heightGuide && <polyline
              className="measurement-height-guide"
              points={heightGuide.map((v) => v.join(",")).join(" ")}
              strokeDasharray="6 4"
              opacity=".7"
              fill="none"
            />}
            {rightAngle?.every(Boolean) && <polyline
              className="measurement-height-corner"
              points={rightAngle.map((v) => v.join(",")).join(" ")}
              strokeWidth="1"
              opacity=".7"
              fill="none"
            />}
            {p.every(Boolean) &&
              (m.type === "area" || m.type === "volume" ? (
                <polygon
                  points={p.map((v) => v.join(",")).join(" ")}
                  fill="rgba(255,202,80,.12)"
                />
              ) : (
                <polyline
                  points={p.map((v) => v.join(",")).join(" ")}
                  fill="none"
                />
              ))}
            {p.map((v, i) => v && <circle key={i} cx={v[0]} cy={v[1]} r="4" />)}
            <line
              x1={first[0]}
              y1={first[1]}
              x2={x}
              y2={y - 5}
              strokeWidth="1"
              opacity=".5"
            />
            <rect
              x={x - 3}
              y={y - 14}
              width={labelWidth + 6}
              height="19"
              rx="3"
              fill="#18212d"
              stroke="none"
              opacity=".88"
            />
            <text x={x} y={y}>
              {label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
