import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../types";

const REQUEST_ID_HEADER = "X-Request-Id";

/**
 * 为每个请求分配稳定 request ID：优先采用入口网关传入的合法值，
 * 否则生成 UUID v4。写入响应头并存入 context，贯穿日志与统一响应信封。
 */
export const requestIdMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const incoming = c.req.header(REQUEST_ID_HEADER);
  const requestId =
    incoming && /^[A-Za-z0-9\-_.]{1,128}$/.test(incoming) ? incoming : crypto.randomUUID();

  c.set("requestId", requestId);
  c.header(REQUEST_ID_HEADER, requestId);
  await next();
});

export function getRequestId(c: { get(key: "requestId"): string | undefined }): string {
  return c.get("requestId") ?? "unknown";
}
