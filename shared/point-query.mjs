const operators = ['eq','ne','lt','le','gt','ge','in','notIn','between'];
const integerTypes = /^(u?int)(8|16|32|64)$/;
export function validatePredicate(expr) {
  if (expr.version !== 1 || !['all','any'].includes(expr.match) || !Array.isArray(expr.conditions) || !expr.conditions.length || expr.conditions.length > 32) throw new Error('无效的属性条件');
  for (const c of expr.conditions) {
    if (typeof c.field !== 'string' || !c.field || c.field.length > 200 || !operators.includes(c.op) ||
      !['uint8','int8','uint16','int16','uint32','int32','uint64','int64','float','float32','double','float64'].includes(c.type) ||
      (c.element !== undefined && (!Number.isInteger(c.element) || c.element < 0 || c.element > 63))) throw new Error('无效的属性条件');
    const values = ['in','notIn','between'].includes(c.op) ? c.value : [c.value];
    if (!Array.isArray(values) || !values.length || values.length > 256 || (c.op === 'between' && values.length !== 2)) throw new Error('无效的属性条件');
    for (const value of values) {
      if (c.type.endsWith('64') && integerTypes.test(c.type)) {
        if (typeof value !== 'string' || !/^-?\d{1,20}$/.test(value)) throw new Error('64 位整数条件必须使用十进制字符串');
        const n = BigInt(value), unsigned = c.type === 'uint64';
        if (n < (unsigned ? 0n : -(1n << 63n)) || n > (unsigned ? (1n << 64n)-1n : (1n << 63n)-1n)) throw new Error('属性条件超出类型范围');
      } else if (!Number.isFinite(value) || (integerTypes.test(c.type) && !Number.isSafeInteger(value))) throw new Error('无效的属性条件');
    }
  }
}
export function predicateValue(expr, context) {
  const results = expr.conditions.map(c => {
    let value;
    const expected = c.field === 'classification' ? 'uint8' : /^coordinate\.[XYZ]$/.test(c.field) ? 'double' : context?.fieldType?.(c.field);
    if (expected !== c.type) return null;
    if (c.field === 'classification') value = context?.category;
    else if (/^coordinate\.[XYZ]$/.test(c.field)) value = context?.coordinates?.['XYZ'.indexOf(c.field.at(-1))];
    else value = context?.source?.(c.field,c.element || 0);
    if (value === undefined || value === null || (typeof value === 'number' && !Number.isFinite(value))) return null;
    const wide = ['int64','uint64'].includes(c.type), convert = v => wide ? BigInt(v) : v;
    // Do not reinterpret a floating source as an integer or narrow a BigInt.
    if (wide !== (typeof value === 'bigint')) return null;
    const values = ['in','notIn','between'].includes(c.op) ? c.value.map(convert) : [convert(c.value)], a = values[0];
    return c.op === 'eq' ? value === a : c.op === 'ne' ? value !== a : c.op === 'lt' ? value < a : c.op === 'le' ? value <= a : c.op === 'gt' ? value > a : c.op === 'ge' ? value >= a : c.op === 'between' ? value >= a && value <= values[1] : c.op === 'in' ? values.includes(value) : !values.includes(value);
  });
  if (expr.match === 'all') return results.includes(false) ? false : results.includes(null) ? null : true;
  return results.includes(true) ? true : results.includes(null) ? null : false;
}
