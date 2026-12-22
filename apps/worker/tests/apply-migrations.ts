import { applyD1Migrations, env } from "cloudflare:test";

// setupFiles 可能在隔离存储外多次运行；applyD1Migrations 幂等，仅应用未应用的迁移。
await applyD1Migrations(env.DB, env.MIGRATIONS);
