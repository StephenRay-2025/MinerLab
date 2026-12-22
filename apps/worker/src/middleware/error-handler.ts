import { ApiException } from "chanfana";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { AppEnv } from "../types";
import { getRequestId } from "./request-id";

/** Chanfana 数字错误码 -> MemeLab 稳定字符串码。 */
const CODE_MAP: Record<number, string> = {
  7000: "INTERNAL_ERROR",
  7001: "VALIDATION_ERROR",
  7002: "NOT_FOUND",
  7003: "UNAUTHORIZED",
  7004: "FORBIDDEN",
  7005: "METHOD_NOT_ALLOWED",
  7006: "CONFLICT",
  7007: "UNPROCESSABLE_ENTITY",
  7008: "TOO_MANY_REQUESTS",
  7009: "INTERNAL_ERROR",
  7010: "BAD_GATEWAY",
  7011: "SERVICE_UNAVAILABLE",
  7012: "GATEWAY_TIMEOUT",
  7013: "INTERNAL_ERROR",
};

/** 按 HTTP 状态推导的兜底错误码。 */
const STATUS_CODE: Record<number, string> = {
  400: "BAD_REQUEST",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  405: "METHOD_NOT_ALLOWED",
  409: "CONFLICT",
  422: "UNPROCESSABLE_ENTITY",
  429: "TOO_MANY_REQUESTS",
  500: "INTERNAL_ERROR",
  502: "BAD_GATEWAY",
  503: "SERVICE_UNAVAILABLE",
  504: "GATEWAY_TIMEOUT",
};

/** chanfana 2.8.3 的 buildResponse() 元素结构。 */
type ApiErrorObject = { code: number; message: string; path?: unknown };

type ErrorDetail = { code: string; message: string; path?: string[] };

function toDetail(raw: ApiErrorObject): ErrorDetail {
  const detail: ErrorDetail = {
    code: CODE_MAP[raw.code] ?? `CHANFANA_${raw.code}`,
    message: raw.message,
  };
  if (Array.isArray(raw.path)) {
    detail.path = raw.path.map(String);
  }
  return detail;
}

function envelope(code: string, message: string, details: ErrorDetail[], requestId: string) {
  return {
    ok: false as const,
    error: { code, message, details },
    meta: { requestId },
  };
}

function logError(err: unknown, requestId: string, status: number): void {
  // 结构化日志：只记录类型与摘要，绝不记录堆栈、密钥或请求体。
  const summary = err instanceof Error ? err.message : String(err);
  console.error(
    JSON.stringify({
      level: "error",
      requestId,
      status,
      errorType: err instanceof Error ? err.constructor.name : "NonError",
      summary: summary.slice(0, 300),
    }),
  );
}

/**
 * 全局错误处理：
 * - ApiException（Chanfana 直接抛出） -> 读取 buildResponse() 映射。
 * - HTTPException（Chanfana Hono 适配器把 ApiException 包装进来） -> 读取 res 中的 errors。
 * - 未知错误 -> 500 通用文案，不泄露内部细节。
 */
export async function onError(err: unknown, c: Context<AppEnv>): Promise<Response> {
  const requestId = getRequestId(c);
  let status = 500;
  let details: ErrorDetail[] = [];
  let topCode = "INTERNAL_ERROR";
  let topMessage = "Request could not be completed";

  if (err instanceof ApiException) {
    status = err.status;
    details = err.buildResponse().map(toDetail);
    topCode = details[0]?.code ?? STATUS_CODE[status] ?? "INTERNAL_ERROR";
    topMessage = err.isVisible ? err.message || err.default_message : "Internal Error";
    logError(err, requestId, status);
  } else if (err instanceof HTTPException) {
    status = err.status;
    topCode = STATUS_CODE[status] ?? "INTERNAL_ERROR";
    topMessage = err.message || STATUS_CODE[status] || "Request could not be completed";

    if (err.res) {
      try {
        const body = (await err.res.json()) as { errors?: ApiErrorObject[] };
        if (Array.isArray(body.errors) && body.errors.length > 0) {
          details = body.errors.map(toDetail);
          topCode = details[0]?.code ?? topCode;
          // 校验类错误保留可读文案；服务端不可见错误统一收敛为 Internal Error。
          topMessage = status < 500 ? (details[0]?.message ?? topMessage) : "Internal Error";
        }
      } catch {
        // 无法解析内部响应体时，维持通用错误文案，不向外泄露。
      }
    }
    logError(err, requestId, status);
  } else {
    logError(err, requestId, status);
  }

  return c.json(envelope(topCode, topMessage, details, requestId), status as ContentfulStatusCode);
}
