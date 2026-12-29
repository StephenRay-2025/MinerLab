import { describe, expect, it, vi } from "vitest";

vi.mock("node:child_process", () => ({
  spawn: vi.fn(),
}));

import { spawn } from "node:child_process";
import { curlFetch } from "../../scripts/curl-fetch";

describe("Actions curl transport adapter", () => {
  it("parses proxied multi-header responses and forwards custom headers", async () => {
    const payload = {
      id: "pearlusdt",
      name: "PEARL/USDT",
      last: "1.3203",
      open: "1.3352",
      high: "1.38",
      low: "1.3",
      volume: "685232.63",
      amount: "510815.18",
    };
    const stdout =
      "HTTP/1.1 200 Connection Established\r\nProxy-Agent: test\r\n\r\n" +
      "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n" +
      JSON.stringify(payload);

    vi.mocked(spawn).mockImplementation(() => {
      const emitter = {
        stdout: { setEncoding: vi.fn(), on: vi.fn() },
        stderr: { setEncoding: vi.fn(), on: vi.fn() },
        on: vi.fn((event: string, cb: (code?: number) => void) => {
          if (event === "close") queueMicrotask(() => cb(0));
          return emitter;
        }),
      };
      queueMicrotask(() => {
        emitter.stdout.on.mock.calls.find(([e]) => e === "data")?.[1](stdout);
      });
      return emitter as never;
    });

    const res = await curlFetch("https://safetrade.com/api/v2/trade/public/tickers/pearlusdt", {
      headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: "pearlusdt", last: "1.3203" });
    const args = vi.mocked(spawn).mock.calls[0][1] as string[];
    expect(args).toContain("User-Agent: Mozilla/5.0");
    expect(args).toContain("Accept: application/json");
  });
});
