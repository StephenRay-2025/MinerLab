import type { Context } from "hono";

export type Variables = {
  requestId: string;
};

export type AppEnv = {
  Bindings: Env;
  Variables: Variables;
};

export type AppContext = Context<AppEnv>;

/** Chanfana endpoint generic: handle(c) argument tuple. */
export type HandleArgs = [AppContext];
