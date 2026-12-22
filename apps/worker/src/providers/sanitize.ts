/**
 * 原始响应脱敏留存（v0.2.0 / ADR-0001）。
 * 只保留可审计的字段摘要：移除疑似敏感的键名，截断超长字符串与整体体积，
 * 绝不把密钥、请求头或完整报文写入 D1。
 */
const SENSITIVE_KEY = /(apikey|secret|token|password|signature|authorization|cookie|privatekey)/i;
const MAX_STRING = 200;
const MAX_JSON = 2000;

export function sanitizeRaw(raw: unknown, maxJson = MAX_JSON): string | null {
  try {
    const cleaned = JSON.parse(
      JSON.stringify(raw, (_key, value: unknown) => {
        if (SENSITIVE_KEY.test(_key)) return "[REDACTED]";
        if (typeof value === "string" && value.length > MAX_STRING) {
          return `${value.slice(0, MAX_STRING)}...`;
        }
        return value;
      }),
    );
    const text = JSON.stringify(cleaned);
    return text.length > maxJson ? `${text.slice(0, maxJson)}...` : text;
  } catch {
    return null;
  }
}
