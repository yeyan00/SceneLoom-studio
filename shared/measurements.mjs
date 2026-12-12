import { validateClassFilter } from "./render-style.mjs";
export const measurementTypes = [
  "point",
  "distance",
  "polyline",
  "height",
  "area",
  "angle",
  "volume",
];
export const minimumPoints = {
  point: 1,
  distance: 2,
  polyline: 2,
  height: 2,
  area: 3,
  angle: 3,
  volume: 3,
};
export function validateMeasurementCrs(value) {
  if (typeof value !== 'string' || value.length > 8192) throw new Error('无效的导出坐标参考');
}
export function sourceMeasurementUnit(metadata) {
  const value =
    metadata?.unit ||
    metadata?.units ||
    metadata?.attributes?.find((a) => a.name === "position")?.unit;
  if (typeof value !== "string") return "raw";
  const unit = value.trim().toLowerCase();
  if (["m", "meter", "meters", "metre", "metres"].includes(unit)) return "m";
  if (["ft", "foot", "feet"].includes(unit)) return "ft";
  return "raw";
}
export function validateMeasurement(value) {
  if (value?.hiddenClasses !== undefined) validateClassFilter(value.hiddenClasses);
  if (
    !value ||
    !measurementTypes.includes(value.type) ||
    typeof value.id !== "string" ||
    value.id.length > 100 ||
    typeof value.name !== "string" ||
    value.name.length > 120 ||
    typeof value.visible !== "boolean" ||
    !Array.isArray(value.points) ||
    value.points.length < minimumPoints[value.type] ||
    value.points.length > 2048 ||
    !value.points.every(
      (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite),
    )
  )
    throw new Error("无效的测量数据");
  if (
    ["point", "distance", "height", "angle"].includes(value.type) &&
    value.points.length !== minimumPoints[value.type]
  )
    throw new Error("无效的测量数据");
  if (
    value.result &&
    (value.type !== "volume" ||
      !["fill", "cut", "net", "sampledArea", "gridArea", "coverage"].every(
        (key) => Number.isFinite(value.result[key]),
      ) ||
      value.result.coverage < 0 ||
      value.result.coverage > 1)
  )
    throw new Error("无效的测量数据");
  if (["area", "volume"].includes(value.type)) validateBoundary(value.points);
  if (
    value.type === "volume" &&
    (!(value.cellSize > 0) ||
      !Number.isFinite(value.cellSize) ||
      !Number.isFinite(value.base))
  )
    throw new Error("无效的体积参数");
}
export function insidePolygon(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i],
      b = points[j];
    if (
      a[1] > y !== b[1] > y &&
      x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
  }
  return inside;
}
export function polygonArea(points) {
  const [x, y] = points[0];
  return (
    Math.abs(
      points.reduce((sum, a, i) => {
        const b = points[(i + 1) % points.length];
        return sum + (a[0] - x) * (b[1] - y) - (b[0] - x) * (a[1] - y);
      }, 0),
    ) / 2
  );
}
export function validateBoundary(points) {
  if (polygonArea(points) < 1e-10) throw new Error("测量边界面积过小");
  const cross = (a, b, c) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const on = (a, b, p) =>
    Math.abs(cross(a, b, p)) < 1e-10 &&
    p[0] >= Math.min(a[0], b[0]) &&
    p[0] <= Math.max(a[0], b[0]) &&
    p[1] >= Math.min(a[1], b[1]) &&
    p[1] <= Math.max(a[1], b[1]);
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++) {
      if (j === i + 1 || (i === 0 && j === points.length - 1)) continue;
      const a = points[i],
        b = points[(i + 1) % points.length],
        c = points[j],
        d = points[(j + 1) % points.length];
      if (
        (cross(a, b, c) * cross(a, b, d) < 0 &&
          cross(c, d, a) * cross(c, d, b) < 0) ||
        on(a, b, c) ||
        on(a, b, d) ||
        on(c, d, a) ||
        on(c, d, b)
      )
        throw new Error("测量边界不能自相交");
    }
}
export function measurementValues(type, points) {
  const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  const segments = points.slice(1).map((p, i) => distance(points[i], p));
  if (type === "point") return { coordinates: points[0] };
  if (type === "angle") {
    const a = points[0].map((v, i) => v - points[1][i]),
      b = points[2].map((v, i) => v - points[1][i]);
    const length = Math.hypot(...a) * Math.hypot(...b);
    if (length < 1e-12) throw new Error("角度测量点不能重合");
    return {
      angle:
        (Math.acos(
          Math.max(
            -1,
            Math.min(1, a.reduce((s, v, i) => s + v * b[i], 0) / length),
          ),
        ) *
          180) /
        Math.PI,
    };
  }
  if (type === "area" || type === "volume") {
    validateBoundary(points);
    return {
      area: polygonArea(points),
      perimeter:
        segments.reduce((s, v) => s + v, 0) +
        distance(points.at(-1), points[0]),
    };
  }
  return {
    length: segments.reduce((s, v) => s + v, 0),
    segments,
    horizontal: Math.hypot(
      points.at(-1)[0] - points[0][0],
      points.at(-1)[1] - points[0][1],
    ),
    height: points.at(-1)[2] - points[0][2],
  };
}
// A single-valued surface: highest non-deleted point in each XY cell. Empty
// cells remain empty; no invented surface or extrapolated volume is included.
export function createVolumeGrid(points, cellSize, base) {
  validateBoundary(points);
  const min = [0, 1].map((i) => Math.min(...points.map((p) => p[i]))),
    max = [0, 1].map((i) => Math.max(...points.map((p) => p[i])));
  const width = Math.ceil((max[0] - min[0]) / cellSize),
    height = Math.ceil((max[1] - min[1]) / cellSize);
  if (
    !(cellSize > 0) ||
    !Number.isFinite(base) ||
    !Number.isSafeInteger(width * height) ||
    width * height > 1000000
  )
    throw new Error("体积网格过大，请增大网格尺寸");
  const top = new Float64Array(width * height).fill(-Infinity);
  return {
    add(x, y, z) {
      if (x < min[0] || y < min[1] || x > max[0] || y > max[1]) return;
      if (!insidePolygon(x, y, points)) return;
      const i = Math.min(width - 1, Math.floor((x - min[0]) / cellSize)),
        j = Math.min(height - 1, Math.floor((y - min[1]) / cellSize));
      if (i >= 0 && j >= 0 && i < width && j < height)
        top[j * width + i] = Math.max(top[j * width + i], z);
    },
    finish() {
      let fill = 0,
        cut = 0,
        sampledArea = 0,
        gridArea = 0,
        occupied = 0;
      for (let j = 0; j < height; j++)
        for (let i = 0; i < width; i++) {
          const dx = Math.min(cellSize, max[0] - min[0] - i * cellSize),
            dy = Math.min(cellSize, max[1] - min[1] - j * cellSize);
          if (
            !insidePolygon(
              min[0] + i * cellSize + dx / 2,
              min[1] + j * cellSize + dy / 2,
              points,
            )
          )
            continue;
          const area = dx * dy;
          gridArea += area;
          const z = top[j * width + i];
          if (!Number.isFinite(z)) continue;
          occupied++;
          sampledArea += area;
          if (z >= base) cut += (z - base) * area;
          else fill += (base - z) * area;
        }
      if (!occupied) throw new Error("边界内没有可用于体积测量的点");
      return {
        fill,
        cut,
        net: cut - fill,
        sampledArea,
        gridArea,
        coverage: gridArea ? sampledArea / gridArea : 0,
        occupied,
        method: "highest-point-grid",
        cellSize,
        base,
      };
    },
  };
}
