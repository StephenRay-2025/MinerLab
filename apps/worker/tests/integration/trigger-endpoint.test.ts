import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { computeHmacSha256, buildSigningString } from "../../src/trigger/signature";

const SECRET = "test-trigger-secret-0123456789";
const PATH = "/api/internal/trigger";
const BASE = "http://local.test";

async function signedRequest(
  body: string,
  overrides: {
    timestamp?: string;
    nonce?: string;
    signature?: string;
    secret?: string;
  } = {},
) {
  const timestamp = overrides.timestamp ?? Math.floor(Date.now() / 1000).toString();
  const nonce = overrides.nonce ?? `nonce-${crypto.randomUUID()}`;
  const signature =
    overrides.signature ??
    (await computeHmacSha256(
      overrides.secret ?? SECRET,
      buildSigningString(Number(timestamp), "POST", PATH, body),
    ));
  return SELF.fetch(`${BASE}${PATH}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-MemeLab-Timestamp": timestamp,
      "X-MemeLab-Nonce": nonce,
      "X-MemeLab-Signature": signature,
    },
    body,
  });
}

describe("signed trigger endpoint (ADR-0009)", () => {
  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM task_lease"),
      env.DB.prepare("DELETE FROM job_runs"),
      env.DB.prepare("DELETE FROM incident_log"),
    ]);
  });

  it("rejects requests with a missing or bad signature", async () => {
    const noSig = await SELF.fetch(`${BASE}${PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ task: "health" }),
    });
    expect(noSig.status).toBe(401);
    const body = (await noSig.json()) as { ok: boolean; error: { code: string } };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("UNAUTHORIZED");

    const badSig = await signedRequest(JSON.stringify({ task: "health" }), {
      secret: "wrong-secret-wrong-secret",
    });
    expect(badSig.status).toBe(401);
  });

  it("rejects stale timestamps", async () => {
    const stale = Math.floor(Date.now() / 1000 - 3600).toString();
    const res = await signedRequest(JSON.stringify({ task: "health" }), { timestamp: stale });
    expect(res.status).toBe(401);
  });

  it("rejects unknown tasks and malformed payloads", async () => {
    const unknown = await signedRequest(JSON.stringify({ task: "drop-all-tables" }));
    expect(unknown.status).toBe(400);
    const malformed = await signedRequest("not-json");
    expect(malformed.status).toBe(400);
  });

  it("accepts a signed health task and returns 202 with accepted=true", async () => {
    const res = await signedRequest(JSON.stringify({ task: "health" }));
    expect(res.status).toBe(202);
    const body = (await res.json()) as {
      ok: boolean;
      data: { task: string; accepted: boolean; reason: string };
    };
    expect(body.ok).toBe(true);
    expect(body.data).toMatchObject({ task: "health", accepted: true, reason: "ACCEPTED" });
  });

  it("rejects a replayed nonce with 409 DUPLICATE", async () => {
    const body = JSON.stringify({ task: "health" });
    const nonce = `fixed-nonce-${crypto.randomUUID()}`;
    const first = await signedRequest(body, { nonce });
    expect(first.status).toBe(202);

    // 注意：后台 waitUntil 释放租约后，相同 nonce 仍会因保留 idempotency_key 被判为 DUPLICATE。
    const replay = await signedRequest(body, { nonce });
    expect(replay.status).toBe(409);
    const parsed = (await replay.json()) as { data: { accepted: boolean; reason: string } };
    expect(parsed.data).toMatchObject({ accepted: false, reason: "DUPLICATE" });
  });

  it("uses a different nonce for a subsequent run of the same task", async () => {
    const body = JSON.stringify({ task: "health" });
    const first = await signedRequest(body, { nonce: `a-${crypto.randomUUID()}` });
    const second = await signedRequest(body, { nonce: `b-${crypto.randomUUID()}` });
    expect(first.status).toBe(202);
    // 租约可能尚未释放，HELD(202) 与 ACCEPTED(202) 都属可接受的幂等行为。
    expect(second.status).toBe(202);
  });
});
