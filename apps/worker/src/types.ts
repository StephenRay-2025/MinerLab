import type { Context } from "hono";

export type Variables = {
  requestId: string;
  /** 已验签的原始请求体，由各 handler 按自身契约解析。 */
  triggerRawBody: string;
  triggerNonce: string;
};

export type AppEnv = {
  Bindings: Env;
  Variables: Variables;
};

export type AppContext = Context<AppEnv>;

/** Chanfana endpoint generic: handle(c) argument tuple. */
export type HandleArgs = [AppContext];
