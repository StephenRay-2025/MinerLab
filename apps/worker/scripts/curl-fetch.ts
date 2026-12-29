/**
 * Actions 出口专用 curl 传输适配器（实现 providers/types.ts 的 FetchLike）。
 *
 * 背景：SafeTrade 的 Cloudflare 按 TLS/JA3 指纹拦截 Node/undici fetch（同一出口 IP 下
 * curl 返回 200，Node fetch 返回 403）。Provider 解析与错误分类保持纯函数、注入式不变，
 * 仅把传输层替换为 Actions runner 自带的 curl，不引入任何第三方代理或凭据。
 */
import { spawn } from "node:child_process";
import type { FetchLike } from "../src/providers/types";

const MAX_STDERR = 200;

export const curlFetch: FetchLike = async (input, init) => {
  const url = String(input);
  const timeoutSec = 20;
  const args = ["-sS", "-i", "--max-time", String(timeoutSec)];
  const headers = init?.headers;
  if (headers) {
    const entries =
      headers instanceof Headers
        ? Array.from(headers.entries())
        : Array.isArray(headers)
          ? headers
          : Object.entries(headers as Record<string, string>);
    for (const [name, value] of entries) {
      args.push("-H", `${name}: ${value}`);
    }
  }
  args.push(url);

  const { stdout } = await new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn("curl", args, { signal: init?.signal ?? undefined });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      out += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      err += chunk.slice(0, MAX_STDERR);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve({ stdout: out, stderr: err });
      else reject(new Error(`curl exited with ${code}: ${err.trim().slice(0, MAX_STDERR)}`));
    });
  });

  // 经 HTTP 代理时 curl 输出可能包含多个头块（如 "200 Connection Established" + 真实响应头），
  // 取最后一个 HTTP 状态行所在头块，其后全部为响应体。
  const parts = stdout.split("\r\n\r\n");
  let headerIndex = -1;
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    if (/^HTTP\/\S+\s+\d{3}/.test(parts[i].trimStart())) {
      headerIndex = i;
      break;
    }
  }
  if (headerIndex < 0) throw new Error("curl response missing HTTP status line");
  const body = parts.slice(headerIndex + 1).join("\r\n\r\n");
  const statusLine = parts[headerIndex].trimStart().split(/\r?\n/)[0] ?? "";
  const status = Number(statusLine.split(" ")[1]);
  if (!Number.isFinite(status) || status < 100) {
    throw new Error(`curl failed to parse status: ${statusLine}`);
  }
  return new Response(body, { status });
};
