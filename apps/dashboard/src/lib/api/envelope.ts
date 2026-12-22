/**
 * 统一信封解包与错误映射（v0.7.0 / ADR-0006）。
 * 后端统一信封：成功 {ok:true,data,meta}；失败 {ok:false,error:{code,message,details},meta}。
 */

export interface ApiMeta {
  requestId: string;
}

export interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string; details: unknown[] };
  meta: ApiMeta;
}

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly requestId: string | undefined,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** 4xx 的可读文案映射（不暴露堆栈/内部细节）。 */
const CLIENT_MESSAGES: Record<string, string> = {
  VALIDATION_ERROR: "请求参数有误，请检查输入。",
  UNAUTHORIZED: "请先登录（管理接口需要访问权限）。",
  FORBIDDEN: "你没有执行此操作的权限。",
  NOT_FOUND: "请求的数据不存在。",
  RATE_LIMITED: "操作过于频繁，请稍后再试。",
  TOO_MANY_REQUESTS: "操作过于频繁，请稍后再试。",
};

export function friendlyMessage(status: number, code: string, raw?: string): string {
  if (status >= 500) return "服务暂时不可用，请稍后重试。";
  if (status === 0) return "网络连接失败，请检查网络后重试。";
  return CLIENT_MESSAGES[code] ?? raw ?? "请求失败，请稍后重试。";
}

/** 解包响应；非 2xx 或 ok:false 抛 ApiError（携带稳定错误码与 requestId）。 */
export function unwrapEnvelope<T>(status: number, body: ApiEnvelope<T>): T {
  if (status >= 200 && status < 300 && body?.ok === true) {
    return body.data as T;
  }
  const code = body?.error?.code ?? `HTTP_${status}`;
  const requestId = body?.meta?.requestId;
  const message = friendlyMessage(status, code, body?.error?.message);
  throw new ApiError(code, message, status, requestId);
}

/** 是否应对该错误重试：仅 5xx（最多 3 次，由调用方计数），4xx 不重试。 */
export function shouldRetry(status: number): boolean {
  return status >= 500;
}

/** 生成带 requestId 的离线提示文案。 */
export function offlineNotice(): string {
  return "当前处于离线状态，展示的数据可能不是最新的。";
}
