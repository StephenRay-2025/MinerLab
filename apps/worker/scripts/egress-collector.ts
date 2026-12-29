/**
 * 策略 C 出口采集脚本（ADR-0010）：在 GitHub Actions runner 上以独立出口 IP
 * 复用 Worker 的 Provider 解析逻辑，采集被 Cloudflare 边缘封锁的源，
 * 并用 ADR-0009 的 HMAC 签名回推到 Worker 摄入端点。
 *
 * 用法：
 *   --probe   只探测各源可达性并打印状态码，不回推（对应 EGRESS_PROBE.md）
 *   默认      采集并回推成功 ticker 或失败报告（不伪造数据）
 */
import { getProvider, toProviderError } from "../src/providers";
import { allEgressCollectionTargets } from "../src/providers/availability";
import { buildSigningString, computeHmacSha256 } from "../src/trigger/signature";
import { curlFetch } from "./curl-fetch";

const INGEST_PATH = "/api/internal/ingest";
const TIMEOUT_MS = 20_000;

async function postSigned(workerUrl: string, secret: string, body: string): Promise<number> {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = crypto.randomUUID();
  const signature = await computeHmacSha256(
    secret,
    buildSigningString(Number(timestamp), "POST", INGEST_PATH, body),
  );
  const res = await fetch(`${workerUrl.replace(/\/$/, "")}${INGEST_PATH}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-MemeLab-Timestamp": timestamp,
      "X-MemeLab-Nonce": nonce,
      "X-MemeLab-Signature": signature,
    },
    body,
  });
  return res.status;
}

async function main(): Promise<void> {
  const probeOnly = process.argv.includes("--probe");
  const workerUrl = process.env.MEMELAB_WORKER_URL ?? process.env.WORKER_URL ?? "";
  const secret = process.env.MEMELAB_TRIGGER_SECRET ?? process.env.TRIGGER_SECRET ?? "";
  if (!probeOnly && (!workerUrl || secret.length < 16)) {
    console.error("::error::MEMELAB_WORKER_URL / MEMELAB_TRIGGER_SECRET not configured");
    process.exitCode = 1;
    return;
  }

  let okCount = 0;
  let failedCount = 0;

  // 串行执行，避免并行触发上游限流（DEX Screener 边缘并行 429 的教训）。
  for (const target of allEgressCollectionTargets()) {
    const started = Date.now();
    const observedAt = started;
    try {
      const ticker = await getProvider(target.source).fetchTicker({
        symbol: target.symbol,
        // SafeTrade 的 Cloudflare 按 TLS 指纹拦截 Node/undici；curl 传输在相同出口 IP 下返回 200。
        fetch: target.source === "safetrade" ? curlFetch : fetch,
        now: Date.now,
        timeoutMs: TIMEOUT_MS,
      });
      const durationMs = Math.max(0, Date.now() - started);
      okCount += 1;
      console.log(
        `${target.assetClass.padEnd(13)} ${target.source.padEnd(16)} ${target.symbol.padEnd(28)} 200 ${durationMs}ms`,
      );

      if (!probeOnly) {
        const body = JSON.stringify({
          kind: "ticker",
          source: target.source,
          symbol: target.symbol,
          observedAt,
          cost: 1,
          durationMs,
          ticker,
          errorCode: null,
        });
        const status = await postSigned(workerUrl, secret, body);
        console.log(`ingest ${target.source} status=${status}`);
        if (status !== 200) process.exitCode = 1;
      }
    } catch (err) {
      const durationMs = Math.max(0, Date.now() - started);
      const errorCode = toProviderError(err, target.source).code;
      failedCount += 1;
      console.log(
        `${target.assetClass.padEnd(13)} ${target.source.padEnd(16)} ${target.symbol.padEnd(28)} FAILED ${errorCode} ${durationMs}ms`,
      );
      if (process.env.MEMELAB_EGRESS_DEBUG === "1" && err instanceof Error) {
        console.log(`  debug ${target.source}: ${err.message.slice(0, 160)}`);
      }

      if (!probeOnly) {
        const body = JSON.stringify({
          kind: "failure",
          source: target.source,
          symbol: target.symbol,
          observedAt,
          cost: 1,
          durationMs,
          ticker: null,
          errorCode,
        });
        const status = await postSigned(workerUrl, secret, body);
        console.log(`ingest ${target.source} failure status=${status}`);
        if (status !== 200) process.exitCode = 1;
      }
    }
  }

  console.log(`egress collector done: ok=${okCount} failed=${failedCount} probe=${probeOnly}`);
}

main().catch((err) => {
  console.error(`egress collector fatal: ${err instanceof Error ? err.name : "NonError"}`);
  process.exitCode = 1;
});
