import { ApiException } from "chanfana";
import { createMiddleware } from "hono/factory";
import { isProduction } from "../env";
import type { AppEnv } from "../types";

/**
 * chanfana 2.8.3 只导出基础 ApiException（无 UnauthorizedException/ForbiddenException），
 * 因此在项目内定义带 status/code 的子类，仍由统一 onError 映射为 MemeLab 错误信封。
 */
class AuthException extends ApiException {
  override status: number;
  override code: number;

  constructor(message: string, status: number, code: number) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * 访问控制原则：
 * - 生产环境由 Cloudflare Access 在边缘完成身份认证；Worker 侧做纵深防御，
 *   要求边缘注入的身份断言头存在，缺失即拒绝。
 * - 本地/预览在 DEV_AUTH_BYPASS=true 时允许绕过。
 * - 生产环境永远忽略 DEV_AUTH_BYPASS；未启用 Access 时安全失败。
 */
const ACCESS_ASSERTION_HEADER = "Cf-Access-Authenticated-User-Email";

function authAllowed(env: Env, c: { req: { header(name: string): string | undefined } }): boolean {
  if (isProduction(env)) {
    if (env.ACCESS_ENABLED !== "true") {
      return false;
    }
    const assertion = c.req.header(ACCESS_ASSERTION_HEADER);
    return typeof assertion === "string" && assertion.length > 0;
  }

  return env.DEV_AUTH_BYPASS === "true";
}

/** 管理接口保护中间件。 */
export const requireManagementAuth = createMiddleware<AppEnv>(async (c, next) => {
  if (!authAllowed(c.env, c)) {
    if (isProduction(c.env) && c.env.ACCESS_ENABLED !== "true") {
      throw new AuthException("Management API is not enabled", 403, 7004);
    }
    throw new AuthException("Authentication required", 401, 7003);
  }
  await next();
});

/**
 * 文档页 / openapi.json 保护中间件：
 * 生产且 DOCS_PROTECTED_IN_PROD=true 时要求 Access 身份断言；
 * 本地/预览始终公开，便于调试与契约导出。
 */
export const requireDocsAccess = createMiddleware<AppEnv>(async (c, next) => {
  if (isProduction(c.env) && c.env.DOCS_PROTECTED_IN_PROD === "true") {
    const assertion = c.req.header(ACCESS_ASSERTION_HEADER);
    if (!assertion) {
      throw new AuthException("API documentation requires authentication", 401, 7003);
    }
  }
  await next();
});
