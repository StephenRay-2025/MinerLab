/// <reference types="@cloudflare/vitest-pool-workers/types" />

// 测试运行时由 miniflare 注入 MIGRATIONS 绑定；使用 pool 自带的 D1Migration 类型。
declare namespace Cloudflare {
  interface Env {
    MIGRATIONS: import("cloudflare:test").D1Migration[];
  }
}
