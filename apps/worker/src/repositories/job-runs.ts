import type { z } from "zod";
import {
  JobRunModel,
  SourceStatusModel,
  jobRunSchema,
  sourceStatusSchema,
} from "../endpoints/models/base";

export type JobRun = z.infer<typeof jobRunSchema>;
export type SourceStatus = z.infer<typeof sourceStatusSchema>;

/** 数据访问层：集中 D1 读写，端点与 service 不直接拼 SQL。 */
export async function getLatestJobRun(db: D1Database, jobName: string): Promise<JobRun | null> {
  const result = await db
    .prepare(
      `SELECT * FROM ${JobRunModel.tableName} WHERE job_name = ? ORDER BY started_at DESC LIMIT 1`,
    )
    .bind(jobName)
    .first<Record<string, unknown>>();

  if (!result) return null;
  return jobRunSchema.parse(JobRunModel.serializer(result));
}

export async function listSources(db: D1Database): Promise<SourceStatus[]> {
  const result = await db
    .prepare(`SELECT * FROM ${SourceStatusModel.tableName} ORDER BY source_id ASC`)
    .all<Record<string, unknown>>();

  return (result.results ?? []).map((row) =>
    sourceStatusSchema.parse(SourceStatusModel.serializer(row)),
  );
}
