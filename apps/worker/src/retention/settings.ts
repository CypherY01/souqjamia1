// Task 8.1 (DEC119 j): RETENTION_MODE and RETENTION_LIMIT of the worker's environment.
import { loadWorkerEnv } from "../env.ts";
import type { RetentionSettings } from "./types.ts";

export function retentionSettings(): RetentionSettings {
  const env = loadWorkerEnv();
  return { mode: env.RETENTION_MODE, limit: env.RETENTION_LIMIT };
}
