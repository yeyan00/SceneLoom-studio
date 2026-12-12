import english from "./en.mjs";
export const supportedLocales = ["zh-CN", "en"];
const dynamicMessages = [
  [/^范围读取失败 (\d+)$/, '范围读取失败 {0}', ['0']],
  [/^点块字节数不匹配：(\d+) \/ (\d+)$/, '点块字节数不匹配：{0} / {1}', ['0', '1']],
  [/^转换器退出码 (-?\d+)$/, '转换器退出码 {code}', 'code'],
  [/^体积计算已停止 \((-?\d+)\)$/, '体积计算已停止 ({code})', 'code'],
];
export function translate(locale, key, params = {}) {
  if (locale === 'en' && !english[key]) {
    for (const [pattern, message, name] of dynamicMessages) {
      const match = pattern.exec(String(key));
      if (match) return translate(locale, message, { ...params, ...Object.fromEntries((Array.isArray(name) ? name : [name]).map((key, index) => [key, match[index + 1]])) });
    }
  }
  const template = locale === "en" ? (english[key] ?? key) : key;
  return String(template).replace(
    /\{(\w+)\}/g,
    (match, name) => params[name] ?? match,
  );
}
