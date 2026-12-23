/**
 * 外部调度器请求的 HMAC-SHA256 签名校验（ADR-0009）。
 * 纯函数，便于单测；不记录密钥、签名或请求体。
 */

export const TIMESTAMP_HEADER = "X-MemeLab-Timestamp";
export const NONCE_HEADER = "X-MemeLab-Nonce";
export const SIGNATURE_HEADER = "X-MemeLab-Signature";
/** 时间窗口（秒）：timestamp 头为 Unix 秒，比较统一在秒级进行。 */
export const DEFAULT_TOLERANCE_SECONDS = 300;

/** 签名内容固定为 `${timestamp}.${METHOD}.${path}.${rawBody}`，避免歧义。 */
export function buildSigningString(
  timestamp: number,
  method: string,
  path: string,
  rawBody: string,
): string {
  return `${timestamp}.${method.toUpperCase()}.${path}.${rawBody}`;
}

/** 计算 hex 编码的 HMAC-SHA256（Workers Web Crypto）。 */
export async function computeHmacSha256(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** 定长比较，避免按字节提前返回造成时序侧信道。 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** 时间戳必须在当前时间 ±tolerance 内，防止重放。 */
export function isFreshTimestamp(
  timestamp: number,
  nowSeconds: number,
  toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
): boolean {
  return (
    Number.isInteger(timestamp) &&
    timestamp > 0 &&
    Math.abs(nowSeconds - timestamp) <= toleranceSeconds
  );
}

/** 校验请求三要素是否齐全且格式合法。 */
export function parseSignedHeaders(input: {
  timestamp: string | null;
  nonce: string | null;
  signature: string | null;
}): { timestamp: number; nonce: string; signature: string } | null {
  const { timestamp, nonce, signature } = input;
  if (!timestamp || !nonce || !signature) return null;
  if (!/^\d{10}$/.test(timestamp)) return null;
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(nonce)) return null;
  if (!/^[0-9a-f]{64}$/.test(signature)) return null;
  return { timestamp: Number(timestamp), nonce, signature };
}
