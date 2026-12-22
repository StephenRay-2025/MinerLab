import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

type Envelope<T> = {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string; details: Array<{ code: string; message: string }> };
  meta: { requestId: string };
};

async function get<T>(path: string, headers?: Record<string, string>) {
  const res = await SELF.fetch(`http://local.test${path}`, { headers });
  const body = (await res.json()) as Envelope<T>;
  return { res, body };
}

describe("MemeLab API integration", () => {
  it("GET /health returns unified success envelope with request ID", async () => {
    const { res, body } = await get<{
      status: string;
      checkedAt: number;
      leaseOrPause: { safetyPaused: boolean };
      circuit: { openCount: number };
    }>("/health");

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    // v0.9.0 扩展了健康检查字段，保留 status:"ok" 向后兼容。
    expect(body.data?.status).toBe("ok");
    expect(body.data?.checkedAt).toBeTypeOf("number");
    expect(body.data?.leaseOrPause.safetyPaused).toBe(false);
    expect(body.data?.circuit.openCount).toBe(0);
    expect(body.meta.requestId).toBeTruthy();
    expect(res.headers.get("X-Request-Id")).toBeTruthy();
  });

  it("GET /system/info returns version and environment", async () => {
    const { res, body } = await get<{ name: string; environment: string; version: string }>(
      "/api/v1/system/info",
    );

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data?.name).toBe("MemeLab");
    expect(body.data?.environment).toBe("local");
  });

  it("GET /system/status reflects real D1 status without fabricated data", async () => {
    const { res, body } = await get<{ database: { status: string }; version: string }>(
      "/api/v1/system/status",
    );

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data?.database.status).toBe("healthy");
  });

  it("GET /sources lists declared sources as not_configured", async () => {
    const { res, body } =
      await get<Array<{ source_id: string; status: string }>>("/api/v1/sources");

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data?.length).toBeGreaterThan(0);
    for (const source of body.data ?? []) {
      expect(source.status).toBe("not_configured");
    }
  });

  it("unknown route returns unified NOT_FOUND envelope", async () => {
    const { res, body } = await get("/no-such-route");

    expect(res.status).toBe(404);
    expect(body.ok).toBe(false);
    expect(body.error?.code).toBe("NOT_FOUND");
    expect(body.meta.requestId).toBeTruthy();
  });

  it("echoes a valid incoming request ID", async () => {
    const { res, body } = await get("/health", { "X-Request-Id": "test-request-001" });

    expect(body.meta.requestId).toBe("test-request-001");
    expect(res.headers.get("X-Request-Id")).toBe("test-request-001");
  });

  it("does not grant CORS to a disallowed origin", async () => {
    const res = await SELF.fetch("http://local.test/health", {
      headers: { Origin: "https://evil.example.com" },
    });

    // 安全要求：不允许的来源不得到 Access-Control-Allow-Origin 授权。
    expect(res.headers.get("Access-Control-Allow-Origin")).not.toBe("https://evil.example.com");
  });

  it("grants CORS only to the configured dashboard origin", async () => {
    const res = await SELF.fetch("http://local.test/health", {
      headers: { Origin: "http://localhost:5173" },
    });

    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:5173");
  });
});
