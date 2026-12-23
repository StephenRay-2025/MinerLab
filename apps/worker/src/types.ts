import type { Context } from "hono";
import type { z } from "zod";
import type { triggerBodySchema } from "./trigger/route";

export type Variables = {
  requestId: string;
  triggerBody: z.infer<typeof triggerBodySchema>;
  triggerNonce: string;
};

export type AppEnv = {
  Bindings: Env;
  Variables: Variables;
};

export type AppContext = Context<AppEnv>;

/** Chanfana endpoint generic: handle(c) argument tuple. */
export type HandleArgs = [AppContext];
