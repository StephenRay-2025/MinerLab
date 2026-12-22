import { z } from "zod";

/**
 * 表 -> Zod Model 映射（参考官方模板 TaskModel 范式）。
 * serializer 处理 SQLite INTEGER 到业务类型（boolean / 时间戳）的转换。
 */

export const jobRunSchema = z.object({
  id: z.string(),
  job_name: z.string(),
  trigger_type: z.string(),
  status: z.string(),
  started_at: z.number().int(),
  finished_at: z.number().int().nullable(),
  duration_ms: z.number().int().nullable(),
  error_code: z.string().nullable(),
  error_message: z.string().nullable(),
  metadata_json: z.string().nullable(),
});

export const JobRunModel = {
  tableName: "job_runs",
  primaryKeys: ["id"],
  schema: jobRunSchema,
  serializer: (obj: Record<string, unknown>) => ({
    ...obj,
    finished_at: obj.finished_at == null ? null : Number(obj.finished_at),
    duration_ms: obj.duration_ms == null ? null : Number(obj.duration_ms),
  }),
  serializerObject: jobRunSchema,
};

export const sourceStatusSchema = z.object({
  source_id: z.string(),
  display_name: z.string(),
  status: z.enum(["not_configured", "healthy", "degraded", "down"]),
  last_checked_at: z.number().int().nullable(),
  last_success_at: z.number().int().nullable(),
  last_error_code: z.string().nullable(),
  updated_at: z.number().int(),
});

export const SourceStatusModel = {
  tableName: "source_status",
  primaryKeys: ["source_id"],
  schema: sourceStatusSchema,
  serializer: (obj: Record<string, unknown>) => ({
    ...obj,
    last_checked_at: obj.last_checked_at == null ? null : Number(obj.last_checked_at),
    last_success_at: obj.last_success_at == null ? null : Number(obj.last_success_at),
    updated_at: Number(obj.updated_at),
  }),
  serializerObject: sourceStatusSchema,
};
