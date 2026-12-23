import { describe, expect, it } from "vitest";
import {
  DEFAULT_TOLERANCE_SECONDS,
  buildSigningString,
  computeHmacSha256,
  constantTimeEqual,
  isFreshTimestamp,
  parseSignedHeaders,
} from "../../src/trigger/signature";

const SECRET = "test-trigger-secret-0123456789";
const NOW = 1_800_000_000; // 秒

describe("trigger signature (ADR-0009)", () => {
  it("builds an unambiguous signing string", () => {
    expect(
      buildSigningString(1700000000, "post", "/api/internal/trigger", '{"task":"health"}'),
    ).toBe('1700000000.POST./api/internal/trigger.{"task":"health"}');
  });

  it("computes a deterministic 64-char hex HMAC", async () => {
    const a = await computeHmacSha256(SECRET, "payload");
    const b = await computeHmacSha256(SECRET, "payload");
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await computeHmacSha256(SECRET, "other")).not.toBe(a);
  });

  it("compares in constant time", () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
  });

  it("accepts fresh timestamps and rejects stale or future ones", () => {
    const nowSec = NOW;
    expect(isFreshTimestamp(nowSec, NOW)).toBe(true);
    expect(isFreshTimestamp(nowSec - 60, NOW)).toBe(true);
    expect(isFreshTimestamp(nowSec - DEFAULT_TOLERANCE_SECONDS - 10, NOW)).toBe(false);
    expect(isFreshTimestamp(nowSec + 600, NOW)).toBe(false);
    expect(isFreshTimestamp(Number.NaN, NOW)).toBe(false);
  });

  it("parses and validates signed headers", () => {
    const good = parseSignedHeaders({
      timestamp: "1700000000",
      nonce: "0123456789abcdef0123456789abcdef",
      signature: "a".repeat(64),
    });
    expect(good?.timestamp).toBe(1700000000);
    expect(
      parseSignedHeaders({ timestamp: "bad", nonce: "x".repeat(20), signature: "a".repeat(64) }),
    ).toBeNull();
    expect(
      parseSignedHeaders({ timestamp: "1700000000", nonce: "short", signature: "a".repeat(64) }),
    ).toBeNull();
    expect(
      parseSignedHeaders({ timestamp: "1700000000", nonce: "x".repeat(20), signature: "zz" }),
    ).toBeNull();
  });
});
