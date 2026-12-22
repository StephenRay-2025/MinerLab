import { describe, expect, it } from "vitest";
import { ApiError, friendlyMessage, offlineNotice, shouldRetry, unwrapEnvelope } from "./envelope";

describe("envelope unwrapping", () => {
  it("returns data on a successful envelope", () => {
    const result = unwrapEnvelope(200, {
      ok: true,
      data: { value: 42 },
      meta: { requestId: "r1" },
    });
    expect(result).toEqual({ value: 42 });
  });

  it("throws ApiError with stable code and requestId on error envelope", () => {
    try {
      unwrapEnvelope(400, {
        ok: false,
        error: { code: "VALIDATION_ERROR", message: "raw", details: [] },
        meta: { requestId: "r2" },
      });
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      expect(apiErr.code).toBe("VALIDATION_ERROR");
      expect(apiErr.status).toBe(400);
      expect(apiErr.requestId).toBe("r2");
      expect(apiErr.message).toContain("请求参数");
    }
  });

  it("maps 5xx to a generic friendly message without internals", () => {
    const msg = friendlyMessage(500, "INTERNAL_ERROR", "stack trace secret");
    expect(msg).not.toContain("stack");
    expect(msg).toContain("服务暂时不可用");
  });

  it("only retries 5xx, not 4xx or network errors", () => {
    expect(shouldRetry(500)).toBe(true);
    expect(shouldRetry(503)).toBe(true);
    expect(shouldRetry(400)).toBe(false);
    expect(shouldRetry(0)).toBe(false);
  });

  it("offline notice is user-readable", () => {
    expect(offlineNotice()).toContain("离线");
  });
});
