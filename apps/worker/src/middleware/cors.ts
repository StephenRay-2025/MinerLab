import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";
import { validateEnvironment } from "../env";
import type { AppEnv } from "../types";

/**
 * CORS：仅允许配置的单一 Dashboard 来源，绝不使用通配符。
 * 来源来自环境变量，在环境校验中间件中已确认非空。
 */
export const corsMiddleware = cors({
  origin: (origin, c) => {
    const allowed = (c.env as Env).ALLOWED_ORIGIN;
    return origin === allowed ? origin : "";
  },
  allowMethods: ["GET", "OPTIONS"],
  allowHeaders: ["Content-Type", "X-Request-Id"],
  exposeHeaders: ["X-Request-Id"],
  maxAge: 600,
});

/** 边界校验：每个请求都在进入业务逻辑前校验配置，失败即快速失败。 */
export const envValidationMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  validateEnvironment(c.env);
  await next();
});
