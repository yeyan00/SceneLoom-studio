export const colorRamps = {
  viridis: { label: "Viridis", colors: ["#440154", "#3b528b", "#21918c", "#5ec962", "#fde725"] },
  cividis: { label: "Cividis", colors: ["#00224e", "#434e6c", "#7d7c78", "#bcae6c", "#fee838"] },
  turbo: { label: "Turbo", colors: ["#30123b", "#466be3", "#28bbec", "#32f298", "#a4fc3c", "#efd139", "#fb7e21", "#d02f05", "#7a0403"] },
  terrain: { label: "地形色带", colors: ["#2b6ea1", "#4ea878", "#b8c979", "#dcb45a", "#987454", "#f4f1e8"] },
  gray: { label: "灰度", colors: ["#000000", "#ffffff"] },
  coolwarm: { label: "冷暖色带", colors: ["#3b4cc0", "#8db0fe", "#dddddd", "#f4987a", "#b40426"] },
};
export const scalarModes = ["height", "intensity", "time"];
export const renderModes = ["height", "rgb", "classification", "intensity", "time"];
const scalarReaders = {
  uint8: "getUint8", int8: "getInt8", uint16: "getUint16", int16: "getInt16",
  uint32: "getUint32", int32: "getInt32", float: "getFloat32", float32: "getFloat32",
  double: "getFloat64", float64: "getFloat64",
};
export function scalarReader(attribute) {
  return attribute?.numElements === 1 ? scalarReaders[attribute.type] : undefined;
}
export function renderAttribute(metadata, mode) {
  const names = { height: ["position"], rgb: ["rgb", "rgba"], classification: ["classification"], intensity: ["intensity"], time: ["gps-time", "gps time", "gps_time", "gpstime"] }[mode];
  return metadata?.attributes?.find((a) => names?.includes(a.name.toLowerCase()));
}
export function modeAvailable(metadata, mode) {
  const attr = renderAttribute(metadata, mode);
  return !!attr && (!['intensity', 'time'].includes(mode) || !!scalarReader(attr));
}
export function attributeRange(metadata, mode) {
  const attr = renderAttribute(metadata, mode), k = mode === "height" ? 2 : 0;
  const min = attr?.min?.[k], max = attr?.max?.[k];
  return Number.isFinite(min) && Number.isFinite(max) && max >= min ? [min, max] : null;
}
export function defaultRenderStyle() {
  return {
    version: 1, mode: "height",
    channels: Object.fromEntries(scalarModes.map((mode) => [mode, {
      min: null, max: null, ramp: mode === "intensity" ? "gray" : mode === "height" ? "turbo" : "viridis", reverse: false, gamma: 1,
    }])),
    rgbGamma: 1, hiddenClasses: [], legend: true, pointSize: 3, edl: true,
  };
}
export function resolveRenderStyle(style, metadata) {
  const defaults = defaultRenderStyle();
  const result = { ...defaults, ...style, channels: { ...defaults.channels, ...style?.channels } };
  if (metadata && !modeAvailable(metadata, result.mode)) result.mode = "height";
  return result;
}
export function mappedRange(style, metadata, mode) {
  const channel = style.channels[mode], source = attributeRange(metadata, mode) || [0, 1];
  return [channel.min ?? source[0], channel.max ?? source[1]];
}
export function validateClassFilter(ids) {
  if (!Array.isArray(ids) || ids.length > 256 || new Set(ids).size !== ids.length || !ids.every((id) => Number.isInteger(id) && id >= 0 && id <= 255))
    throw new Error("无效的类别显示过滤");
}
export function validateRenderStyle(style) {
  if (!style || style.version !== 1 || !renderModes.includes(style.mode) || !style.channels || typeof style.channels !== "object") throw new Error("无效的渲染配置");
  validateClassFilter(style.hiddenClasses);
  for (const mode of scalarModes) {
    const c = style.channels[mode];
    if (!c || !Object.hasOwn(colorRamps, c.ramp) || typeof c.reverse !== "boolean" || !Number.isFinite(c.gamma) || c.gamma < 0.1 || c.gamma > 5 || ![c.min, c.max].every((v) => v === null || Number.isFinite(v)) || ((c.min === null) !== (c.max === null)) || (c.min !== null && c.min > c.max)) throw new Error("无效的色带或着色范围");
  }
  if (!Number.isFinite(style.rgbGamma) || style.rgbGamma < 0.1 || style.rgbGamma > 5 || typeof style.legend !== "boolean" || typeof style.edl !== "boolean" || !Number.isFinite(style.pointSize) || style.pointSize < 1 || style.pointSize > 6) throw new Error("无效的渲染参数");
}
export function rampBytes(name, size = 256) {
  const colors = colorRamps[name].colors.map((hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16)));
  const bytes = new Uint8Array(size * 4);
  for (let i = 0; i < size; i++) {
    const t = i / (size - 1) * (colors.length - 1), a = Math.min(colors.length - 2, Math.floor(t)), f = t - a;
    for (let k = 0; k < 3; k++) bytes[i * 4 + k] = Math.round(colors[a][k] * (1 - f) + colors[a + 1][k] * f);
    bytes[i * 4 + 3] = 255;
  }
  return bytes;
}

// Match the shader's gamma, reversal and linear sampling of the 256-entry LUT.
export function rampGradient(channel) {
  const lut = rampBytes(channel.ramp), colors = [];
  for (let i = 0; i < 256; i++) {
    let t = Math.pow(i / 255, 1 / channel.gamma);
    if (channel.reverse) t = 1 - t;
    const p = t * 255, a = Math.min(254, Math.floor(p)), f = p - a;
    const rgb = [0, 1, 2].map((k) =>
      Math.round(lut[a * 4 + k] * (1 - f) + lut[(a + 1) * 4 + k] * f),
    );
    colors.push(`rgb(${rgb.join(",")})`);
  }
  return `linear-gradient(to right, ${colors.join(",")})`;
}
