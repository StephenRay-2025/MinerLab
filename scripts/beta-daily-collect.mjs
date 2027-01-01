#!/usr/bin/env node
/**
 * Beta Day N 确定性采集器（#75 最小窗口 Day 4–7 / #76 / #85）
 *
 * 用法（CF_TOKEN 取环境变量或本地 .env，后者已被 .gitignore 忽略）：
 *   node scripts/beta-daily-collect.mjs --day 4 --date 2027-01-01
 *   node scripts/beta-daily-collect.mjs --day 3 --date 2026-12-31 --no-write
 *
 * 通道约束（2026-12-31 实测）：
 *   - 生产 Worker 域名走默认代理 HTTP_PROXY/HTTPS_PROXY（直连 DNS 污染到 157.240.17.35 超时）
 *   - Cloudflare API / GitHub API 必须 --noproxy '*' 直连（默认代理导致 schannel TLS 握手失败）
 *
 * 纪律：采集失败一律记 null + unavailable，绝不写 0 或补造观测值；本脚本只产出证据与建议行，
 * 不直接改写 BETA_OBSERVATION.md / METRICS_LEDGER.md，由执行者复核后追加。
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "..");
function localEnv(key) {
  const file = resolve(REPO_ROOT, ".env");
  if (!existsSync(file)) return null;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (m?.[1] === key) return m[2].replace(/^['"]|['"]$/g, "").trim();
  }
  return null;
}
const WORKER_URL =
  process.env.WORKER_URL ?? localEnv("WORKER_URL") ?? "https://minerlab.tishaheen988.workers.dev";
const CF_ACC = process.env.CF_ACC ?? localEnv("CF_ACC") ?? "0a01ea744880169edf9649caced08081";
const DB_UUID =
  process.env.DB_UUID ?? localEnv("DB_UUID") ?? "bd532733-fc03-4553-a406-fd3736bddb05";
const REPO = process.env.REPO ?? localEnv("REPO") ?? "StephenRay-2025/MinerLab";
const CF_TOKEN = process.env.CF_TOKEN ?? localEnv("CF_TOKEN") ?? "";

function arg(name, fallback = null) {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 ? (process.argv[idx + 1] ?? fallback) : fallback;
}
const DAY = Number(arg("day", "0"));
const DATE = arg("date", "");
const NO_WRITE = process.argv.includes("--no-write");
if (!Number.isInteger(DAY) || DAY < 1 || DAY > 30 || !/^\d{4}-\d{2}-\d{2}$/.test(DATE)) {
  console.error("usage: --day <1..30> --date YYYY-MM-DD [--no-write]");
  process.exit(2);
}

/** GMT+8 当日零点毫秒与次日零点毫秒（绝对时间戳，与 D1 存储一致） */
const DAY_START_MS = Date.parse(`${DATE}T00:00:00+08:00`);
const DAY_END_MS = DAY_START_MS + 86_400_000;

function curl({ url, noProxy = false, headers = [], body = null, maxTime = 30 }) {
  const args = ["-sS", "--retry", "2", "--retry-all-errors", "--max-time", String(maxTime)];
  if (noProxy) args.push("--noproxy", "*");
  for (const h of headers) args.push("-H", h);
  if (body !== null) args.push("-X", "POST", "-H", "Content-Type: application/json", "-d", body);
  args.push(url);
  return execFileSync("curl", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}
function jsonOrNull(fn) {
  try {
    return JSON.parse(fn());
  } catch {
    return null;
  }
}
function d1(sql) {
  if (!CF_TOKEN) return null;
  const payload = jsonOrNull(() =>
    curl({
      url: `https://api.cloudflare.com/client/v4/accounts/${CF_ACC}/d1/database/${DB_UUID}/query`,
      noProxy: true,
      headers: [`Authorization: Bearer ${CF_TOKEN}`],
      body: JSON.stringify({ sql }),
    }),
  );
  if (!payload?.success) return null;
  return (payload.result ?? [])[0]?.results ?? [];
}
function ghToken() {
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  try {
    return (
      execFileSync("git", ["credential", "fill"], {
        cwd: REPO_ROOT,
        input: "protocol=https\nhost=github.com\n\n",
        encoding: "utf8",
      })
        .split("\n")
        .find((l) => l.startsWith("password="))
        ?.slice("password=".length) ?? ""
    );
  } catch {
    return "";
  }
}
function actionsLast24h() {
  const token = ghToken();
  if (!token) return null;
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const runs = [];
  for (let page = 1; page <= 5; page++) {
    const d = jsonOrNull(() =>
      curl({
        url: `https://api.github.com/repos/${REPO}/actions/runs?event=schedule&per_page=100&page=${page}`,
        noProxy: true,
        headers: ["Authorization: Bearer " + token, "Accept: application/vnd.github+json"],
      }),
    );
    const batch = d?.workflow_runs ?? [];
    runs.push(...batch);
    if (!batch.length || batch[batch.length - 1].created_at < since) break;
  }
  const recent = runs.filter((r) => r.created_at >= since);
  return {
    total: recent.length,
    success: recent.filter((r) => r.conclusion === "success").length,
    failed: recent.filter((r) => r.conclusion !== "success").length,
    latestId: recent[0]?.id ?? null,
  };
}

const unavailable = [];
const health = jsonOrNull(() => curl({ url: `${WORKER_URL}/health` }));
if (!health?.ok) unavailable.push("/health");

const access = {};
for (const p of ["/dashboard/", "/api/v1/overview", "/api/v1/portfolio/risk"]) {
  try {
    const out = execFileSync(
      "curl",
      [
        "-sS",
        "-o",
        process.platform === "win32" ? "NUL" : "/dev/null",
        "-w",
        "%{http_code}",
        "--max-time",
        "15",
        `${WORKER_URL}${p}`,
      ],
      { encoding: "utf8" },
    ).trim();
    access[p] = Number(out) || null;
  } catch {
    access[p] = null;
    unavailable.push(`access:${p}`);
  }
}

const sql = {
  jobRuns: `SELECT status, COUNT(*) AS n FROM job_runs WHERE started_at >= ${DAY_START_MS} AND started_at < ${DAY_END_MS} GROUP BY status`,
  jobErrors: `SELECT error_code, COUNT(*) AS n FROM job_runs WHERE started_at >= ${DAY_START_MS} AND started_at < ${DAY_END_MS} AND error_code IS NOT NULL GROUP BY error_code ORDER BY n DESC`,
  circuits: `SELECT breaker_key, state, failure_count, success_count, last_error_code FROM circuit_breaker_state ORDER BY breaker_key`,
  incidents: `SELECT kind, COUNT(*) AS n FROM incident_log WHERE created_at >= ${DAY_START_MS} AND created_at < ${DAY_END_MS} GROUP BY kind`,
  pauseResume: `SELECT kind, message, created_at FROM incident_log WHERE created_at >= ${DAY_START_MS} AND created_at < ${DAY_END_MS} AND kind IN ('PAUSE','RESUME') ORDER BY created_at ASC`,
  resources: `SELECT MAX(duration_ms) AS max_duration_ms, SUM(d1_read_rows) AS d1_read_rows, SUM(d1_write_rows) AS d1_write_rows, SUM(external_calls) AS external_calls, COUNT(*) AS samples FROM resource_usage_sample WHERE recorded_at >= ${DAY_START_MS} AND recorded_at < ${DAY_END_MS}`,
  callErrors: `SELECT source, error_code, COUNT(*) AS n FROM provider_call_log WHERE observed_at >= ${DAY_START_MS} AND observed_at < ${DAY_END_MS} AND error_code IS NOT NULL GROUP BY source, error_code ORDER BY n DESC`,
  ledger: `SELECT (SELECT COUNT(*) FROM ledger_entry) AS ledger, (SELECT COUNT(*) FROM sim_order) AS orders, (SELECT COUNT(*) FROM position) AS positions`,
  sources: `SELECT status, COUNT(*) AS n FROM source_status GROUP BY status`,
};
const rows = {};
for (const [k, query] of Object.entries(sql)) {
  rows[k] = d1(query);
  if (rows[k] === null) unavailable.push(`d1:${k}`);
}
const actions = actionsLast24h();
if (!actions) unavailable.push("actions:last24h");

/** 显式触发条件判定（OPERATING_SYSTEM.md §3，纯函数） */
function classifyTriggers(s) {
  const out = [];
  const jobs = s.rows.jobRuns ?? [];
  const total = jobs.reduce((a, r) => a + Number(r.n), 0);
  const ok = jobs.find((r) => r.status === "success")?.n ?? 0;
  const failedCodes = (s.rows.jobErrors ?? []).map((r) => String(r.error_code ?? ""));
  if (total > 0 && ok / total < 0.99) out.push("T1");
  if (failedCodes.includes("ALL_SOURCES_FAILED")) out.push("T1");

  const events = s.rows.pauseResume ?? [];
  const pauses = events.filter((e) => e.kind === "PAUSE");
  const resumes = events.filter((e) => e.kind === "RESUME");
  let maxPauseMs = 0;
  let openPause = false;
  for (const p of pauses) {
    const r = resumes.find((x) => Number(x.created_at) >= Number(p.created_at));
    if (r) maxPauseMs = Math.max(maxPauseMs, Number(r.created_at) - Number(p.created_at));
    else openPause = true;
  }
  if (openPause || maxPauseMs > 30 * 60_000) out.push("T2");

  if (
    (s.rows.ledger ?? []).some((r) => Number(r.ledger) + Number(r.orders) + Number(r.positions) > 0)
  ) {
    out.push("T3_REVIEW");
  }
  const consec = (s.rows.callErrors ?? []).filter(
    (r) =>
      ["RATE_LIMIT_EXCEEDED", "EXCHANGE_NOT_AVAILABLE"].includes(String(r.error_code)) &&
      Number(r.n) >= 3,
  );
  if (consec.length) out.push("T4");
  return { triggers: [...new Set(out)], maxPauseMs, openPause };
}

const snapshot = {
  day: DAY,
  date: DATE,
  dayStartMs: DAY_START_MS,
  dayEndMs: DAY_END_MS,
  collectedAt: new Date().toISOString(),
  health,
  access,
  actions,
  rows,
  unavailable,
};
snapshot.triggers = classifyTriggers(snapshot);

if (!NO_WRITE) {
  const dir = resolve(REPO_ROOT, "docs/phases/v0.9.0/observations");
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `day-${DAY}-${DATE}.json`);
  writeFileSync(file, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
  console.log(`EVIDENCE_FILE=${file}`);
}

const d = health?.data ?? {};
const jobs = rows.jobRuns ?? [];
const jobTotal = jobs.reduce((a, r) => a + Number(r.n), 0);
const jobOk = jobs.find((r) => r.status === "success")?.n ?? 0;
const openKeys = (rows.circuits ?? []).filter((r) => r.state === "OPEN").map((r) => r.breaker_key);
const circuitOpens = (rows.incidents ?? []).find((r) => r.kind === "CIRCUIT_OPEN")?.n ?? null;
const pauses = (rows.incidents ?? []).find((r) => r.kind === "PAUSE")?.n ?? null;
const resumes = (rows.incidents ?? []).find((r) => r.kind === "RESUME")?.n ?? null;
const rateLimit = (rows.incidents ?? []).find((r) => r.kind === "RATE_LIMIT")?.n ?? null;
const res = (rows.resources ?? [])[0] ?? null;
const ledger = (rows.ledger ?? [])[0] ?? null;
const unavailableText = unavailable.length ? `未采集：${unavailable.join("、")}` : "全部采集成功";

const suggestedRow = [
  `| ${DAY} | ${DATE} | production / 0.9.0 |`,
  unavailable.includes("d1:jobRuns")
    ? "未采集"
    : `${jobOk}/${jobTotal} 成功（${jobTotal ? ((jobOk / jobTotal) * 100).toFixed(1) : "0.0"}%）`,
  unavailable.includes("d1:circuits")
    ? "未采集"
    : `${openKeys.length} 按源 OPEN（${openKeys.join("、") || "无"}），当日 CIRCUIT_OPEN ${circuitOpens ?? "未采集"} 次`,
  unavailable.includes("d1:pauseResume")
    ? "未采集"
    : `PAUSE ${pauses ?? 0} / RESUME ${resumes ?? 0}；最长暂停 ${(snapshot.triggers.maxPauseMs / 60_000).toFixed(1)} 分钟`,
  unavailable.includes("d1:incidents")
    ? "未采集"
    : `RATE_LIMIT 事件 ${rateLimit ?? 0}（调用日志限流 ${(rows.callErrors ?? []).filter((r) => r.error_code === "RATE_LIMIT_EXCEEDED").reduce((a, r) => a + Number(r.n), 0)} 次）`,
  res
    ? `峰值 ${res.max_duration_ms}ms，读 ${res.d1_read_rows} / 写 ${res.d1_write_rows}，外部调用 ${res.external_calls}`
    : "未采集",
  ledger
    ? `账本 ${ledger.ledger} / 模拟单 ${ledger.orders} / 持仓 ${ledger.positions}，${Number(ledger.ledger) + Number(ledger.orders) + Number(ledger.positions) === 0 ? "零差异" : "需对账"}`
    : "未采集",
  health?.data
    ? `${d.status}，healthy ${d.dataChain?.healthySources}/${d.dataChain?.totalSources}，safetyPaused=${d.leaseOrPause?.safetyPaused}，openCount=${d.circuit?.openCount}，checkedAt=${d.checkedAt}`
    : "未采集",
  `Actions 近24h ${actions ? `${actions.success}/${actions.total}` : "未采集"}；触发 ${snapshot.triggers.triggers.join("/") || "无"}；${unavailableText}`,
].join(" ");

console.log(suggestedRow + " |");
console.log(JSON.stringify({ triggers: snapshot.triggers, actions, unavailable }, null, 2));
