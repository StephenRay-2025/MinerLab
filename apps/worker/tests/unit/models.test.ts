import { describe, expect, it } from "vitest";
import { JobRunModel, SourceStatusModel } from "../../src/endpoints/models/base";

describe("Zod model serializers", () => {
  it("normalizes nullable numeric fields from SQLite INTEGER", () => {
    const parsed = JobRunModel.serializer({
      id: "abc",
      job_name: "system-health-probe",
      trigger_type: "cron",
      status: "success",
      started_at: 1000,
      finished_at: "1010",
      duration_ms: "10",
      error_code: null,
      error_message: null,
      metadata_json: null,
    });

    expect(JobRunModel.schema.parse(parsed)).toMatchObject({
      finished_at: 1010,
      duration_ms: 10,
    });
  });

  it("keeps not_configured as a valid source status", () => {
    const result = SourceStatusModel.schema.safeParse({
      source_id: "binance",
      display_name: "Binance",
      status: "not_configured",
      last_checked_at: null,
      last_success_at: null,
      last_error_code: null,
      updated_at: 1000,
    });
    expect(result.success).toBe(true);
  });
});
