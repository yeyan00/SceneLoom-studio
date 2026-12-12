import proj4 from 'proj4';
import { measurementValues, validateMeasurement, validateMeasurementCrs } from './measurements.mjs';

proj4.defs('EPSG:4978', '+proj=geocent +datum=WGS84 +units=m +no_defs');
export function sourceMeasurementCrs(metadata) {
  return [metadata?.crs, metadata?.projection, metadata?.srs].find(value => typeof value === 'string') || '';
}
export function geoJSONAvailable(crs) {
  if (!crs?.trim()) return false;
  try { proj4(crs.trim(), 'EPSG:4326'); return true; } catch { return false; }
}
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export function sourceCoordinates(point, frame) {
  const { origin, basis } = frame;
  const result = origin.map((v, i) => v + basis[i] * point[0] + basis[3 + i] * point[1] + basis[6 + i] * point[2]);
  if (!result.every(Number.isFinite)) throw new Error('无效的导出坐标');
  return result;
}
function geometry(type, points) {
  if (type === 'point') return { type: 'Point', coordinates: points[0] };
  if (type === 'area' || type === 'volume') {
    const ring = points.map(p => [...p]);
    if (ring[0].some((v, i) => v !== ring.at(-1)[i])) ring.push([...ring[0]]);
    return { type: 'Polygon', coordinates: [ring] };
  }
  return { type: 'LineString', coordinates: points };
}
function wkt(g) {
  const point = p => p.join(' ');
  if (g.type === 'Point') return `POINT Z (${point(g.coordinates)})`;
  if (g.type === 'Polygon') return `POLYGON Z ((${g.coordinates[0].map(point).join(', ')}))`;
  return `LINESTRING Z (${g.coordinates.map(point).join(', ')})`;
}
// RFC 4180 quoting; keep full numeric precision, independent of UI locale.
function csv(rows) {
  const cell = value => {
    if (value === undefined || value === null) return '';
    const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return '\ufeff' + rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

export function exportMeasurements({ measurements, unit = 'raw', crs = '', context = {}, format = 'json' }) {
  if (!Array.isArray(measurements) || !measurements.length) throw new Error('请先选择要导出的测量结果');
  if (!['raw', 'm', 'ft'].includes(unit)) throw new Error('无效的测量单位');
  validateMeasurementCrs(crs);
  const frame = {
    origin: [...(context.origin || [0, 0, 0])],
    basis: [...(context.basis || identity)],
  };
  if (frame.origin.length !== 3 || frame.basis.length !== 9 || ![...frame.origin, ...frame.basis].every(Number.isFinite))
    throw new Error('无效的导出坐标');
  const records = measurements.map(m => {
    validateMeasurement(m);
    const points = m.points.map(p => sourceCoordinates(p, frame));
    return {
      ...structuredClone(m),
      sourcePoints: points,
      geometry: geometry(m.type, points),
      values: measurementValues(m.type, m.points),
      ...(m.type === 'volume' ? { sourceBase: m.base + frame.origin[2] } : {}),
    };
  });
  const source = {
    type: context.type || 'pointcloud', name: context.name || '', revision: context.revision || null,
    crs: crs.trim() || null, frame,
    measurementAxes: context.measurementAxes || 'source-xyz',
    verticalReference: 'unspecified',
  };
  const document = {
    format: 'SceneLoomMeasurements', version: 1, exportedAt: new Date().toISOString(),
    source, measurementUnit: unit, unitMode: 'label-only',
    measurements: records,
  };
  let content, extension, mime;
  if (format === 'json') {
    content = JSON.stringify(document, null, 2); extension = 'json'; mime = 'application/json';
  } else if (format === 'csv' || format === 'vertices') {
    const prefix = ['id', 'name', 'measurement_type', 'visible', 'source_crs', 'measurement_unit', 'measurement_axes'];
    const common = m => [m.id, m.name, m.type, m.visible, source.crs, unit, source.measurementAxes];
    const rows = format === 'vertices'
      ? [[...prefix, 'vertex_index', 'x', 'y', 'z'], ...records.flatMap(m => m.sourcePoints.map((p, i) => [...common(m), i + 1, ...p]))]
      : [[...prefix, 'geometry_wkt', 'length', 'horizontal_distance', 'height_difference', 'area', 'perimeter', 'angle_degrees', 'segments', 'fill', 'cut', 'net', 'base_local', 'base_source', 'cell_size', 'coverage', 'volume_result'],
        ...records.map(m => [...common(m), wkt(m.geometry), m.values.length, m.values.horizontal, m.values.height,
          m.values.area, m.values.perimeter, m.values.angle, m.values.segments,
          m.result?.fill, m.result?.cut, m.result?.net, m.base, m.sourceBase, m.cellSize, m.result?.coverage, m.result])];
    content = csv(rows); extension = 'csv'; mime = 'text/csv;charset=utf-8';
  } else if (format === 'geojson') {
    if (!geoJSONAvailable(crs)) throw new Error('请指定可转换的源坐标系后导出 GeoJSON');
    const converter = proj4(crs.trim(), 'EPSG:4326');
    const geocentric = new proj4.Proj(crs.trim()).projName === 'geocent';
    // geocentric -> geodetic yields WGS84 ellipsoidal height. Other source Z
    // values may be orthometric/local: preserve them in properties, not as RFC 7946 height.
    const hasEllipsoidalHeight = geocentric;
    const features = records.map(m => {
      const points = m.sourcePoints.map(p => {
        const q = converter.forward(p);
        if (!q.every(Number.isFinite) || Math.abs(q[0]) > 180 || Math.abs(q[1]) > 90) throw new Error('坐标转换结果无效，请检查源坐标系');
        return hasEllipsoidalHeight ? q : q.slice(0, 2);
      });
      for (let i = 1; i < points.length; i++) {
        if (Math.abs(points[i][0] - points[i - 1][0]) > 180) throw new Error('跨日期变更线的测量请使用 JSON 或 CSV 导出');
      }
      const g = geometry(m.type, points);
      if (g.type === 'Polygon') {
        const ring = g.coordinates[0];
        if (Math.abs(ring[0][0] - ring.at(-2)[0]) > 180) throw new Error('跨日期变更线的测量请使用 JSON 或 CSV 导出');
        const [x, y] = ring[0];
        const signed = ring.slice(1).reduce((sum, b, i) => sum + (ring[i][0] - x) * (b[1] - y) - (b[0] - x) * (ring[i][1] - y), 0);
        if (signed < 0) ring.reverse();
      }
      return { type: 'Feature', id: m.id, geometry: g, properties: {
        name: m.name, measurement_type: m.type, visible: m.visible, measurement_unit: unit,
        measurement_axes: source.measurementAxes, values: m.values,
        source_points: m.sourcePoints, source_crs: source.crs,
        ...(m.type === 'volume' ? { base: m.base, source_base: m.sourceBase, cell_size: m.cellSize, result: m.result || null } : {}),
      } };
    });
    content = JSON.stringify({ type: 'FeatureCollection', features, sceneloom: {
      ...source, exportedAt: document.exportedAt, geometryCrs: 'OGC:CRS84',
      geometryHeight: hasEllipsoidalHeight ? 'WGS84-ellipsoidal-meters' : 'omitted-source-Z-preserved-in-properties',
      unitMode: 'label-only',
    } }, null, 2);
    extension = 'geojson'; mime = 'application/geo+json';
  } else throw new Error('不支持的测量导出格式');
  const name = (source.name || 'measurements').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80).replace(/[. ]+$/, '') || 'measurements';
  return { content, mime, filename: `${name}-measurements${format === 'vertices' ? '-vertices' : ''}.${extension}` };
}
