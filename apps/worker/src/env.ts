import { z } from "zod";

/**
 * 启动边界校验：环境变量与绑定必须满足最小约束，否则快速失败。
 * 不记录、不返回任何敏感值。
 */
export const envSchema = z.object({
  DB: z.custom<D1Database>((v) => typeof v === "object" && v !== null, {
    message: "D1 database binding 'DB' is required",
  }),
  ENVIRONMENT: z.enum(["local", "preview", "production"]),
  ALLOWED_ORIGIN: z.string().min(1),
  APP_VERSION: z.string().min(1),
  ACCESS_ENABLED: z.enum(["true", "false"]),
  DEV_AUTH_BYPASS: z.enum(["true", "false"]),
  DOCS_PROTECTED_IN_PROD: z.enum(["true", "false"]),
});

export type ValidatedEnv = z.infer<typeof envSchema>;

export function validateEnvironment(raw: Env): ValidatedEnv {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const fields = result.error.issues.map((i) => String(i.path.join(".")) || "(root)").join(", ");
    throw new Error(`Invalid environment configuration: ${fields}`);
  }
  return result.data;
}

export function isProduction(env: Pick<Env, "ENVIRONMENT">): boolean {
  return env.ENVIRONMENT === "production";
}
