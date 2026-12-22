import { contentJson } from "chanfana";
import { z } from "zod";
import type { AppContext } from "../types";
import { getRequestId } from "./request-id";

/** 统一响应信封的 Zod 定义，供 OpenAPI 文档复用。 */
export const metaSchema = z.object({
  requestId: z.string(),
});

export const errorDetailSchema = z.object({
  code: z.string(),
  message: z.string(),
  path: z.array(z.string()).optional(),
});

export const errorBodySchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.array(errorDetailSchema),
});

export const successEnvelopeSchema = <T extends z.ZodTypeAny>(data: T) =>
  z.object({
    ok: z.literal(true),
    data,
    meta: metaSchema,
  });

export const errorEnvelopeSchema = z.object({
  ok: z.literal(false),
  error: errorBodySchema,
  meta: metaSchema,
});

/** 端点的 contentJson 响应片段：统一成功信封。 */
export const okContent = <T extends z.ZodTypeAny>(data: T) =>
  contentJson(successEnvelopeSchema(data));

/** 端点统一成功响应构造器：handle() 直接返回该对象。 */
export function ok<T>(
  c: AppContext,
  data: T,
): {
  ok: true;
  data: T;
  meta: { requestId: string };
} {
  return {
    ok: true as const,
    data,
    meta: { requestId: getRequestId(c) },
  };
}
