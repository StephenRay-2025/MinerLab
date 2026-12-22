import { describe, expect, it } from "vitest";
import { validateEnvironment } from "../../src/env";

const baseEnv = {
  DB: {} as D1Database,
  ENVIRONMENT: "local" as const,
  ALLOWED_ORIGIN: "http://localhost:5173",
  APP_VERSION: "0.1.0-foundation",
  ACCESS_ENABLED: "false" as const,
  DEV_AUTH_BYPASS: "true" as const,
  DOCS_PROTECTED_IN_PROD: "false" as const,
};

describe("environment validation", () => {
  it("accepts a valid local environment", () => {
    expect(validateEnvironment(baseEnv as unknown as Env)).toMatchObject({
      ENVIRONMENT: "local",
      DEV_AUTH_BYPASS: "true",
    });
  });

  it("rejects an invalid environment value", () => {
    expect(() =>
      validateEnvironment({ ...baseEnv, ENVIRONMENT: "staging" } as unknown as Env),
    ).toThrow(/Invalid environment configuration/);
  });

  it("rejects a missing D1 binding", () => {
    expect(() => validateEnvironment({ ...baseEnv, DB: undefined } as unknown as Env)).toThrow(
      /Invalid environment configuration/,
    );
  });
});
