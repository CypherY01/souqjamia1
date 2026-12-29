// Task 8.3 (OPS04, DEC121): tells the owner through Healthchecks.io, one service and one mailbox.
// Two checks there:
//  - "worker": a signal every five minutes while the worker runs and its database answers. No
//    signal for fifteen minutes, and Healthchecks writes to the owner.
//  - "attention": a failure signal at once for job.dead (a job that will not be tried again) and
//    retention.over_limit (DEC119), and a success signal after each clean daily retention run. So
//    a retention job that stops running is noticed too, by the missing signal.
// A signal carries a code and a job kind only, never an identifier, a name or a text. A signal
// that cannot be sent is logged and dropped: the next one is five minutes away, and an alert must
// never stop a job. The addresses are not logged.
import { log as defaultLog } from "@souq/log";
import type { Queryable } from "./db.ts";
import type { JobResult } from "./job.ts";
import type { Logger } from "./loop.ts";

export const HEARTBEAT_MS = 5 * 60_000;
const SEND_TIMEOUT_MS = 10_000;
const SEND_ATTEMPTS = 3;
const SEND_PAUSE_MS = 2_000;

export interface AlertOptions {
  readonly workerUrl: string | undefined;
  readonly attentionUrl: string | undefined;
  readonly db: Queryable;
  readonly logger?: Logger;
  readonly fetch?: typeof fetch;
  readonly intervalMs?: number;
  readonly pauseMs?: number;
}

export interface Alerts {
  /** A job will not be tried again. */
  readonly jobDead: (kind: string) => void;
  /** A job ended well: looks at what the retention jobs found. */
  readonly jobDone: (kind: string, result: JobResult | undefined) => void;
  /** Stops the heartbeat and waits for the signals on their way. */
  readonly stop: () => Promise<void>;
}

export function startAlerts(options: AlertOptions): Alerts {
  const { workerUrl, attentionUrl, db } = options;
  const logger = options.logger ?? defaultLog;
  const send = options.fetch ?? fetch;
  const pauseMs = options.pauseMs ?? SEND_PAUSE_MS;
  const sending = new Set<Promise<void>>();

  async function post(url: string, check: string, body: string): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const answer = await send(url, {
          method: "POST",
          body,
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        });
        await answer.body?.cancel();
        if (answer.ok) return;
      } catch {
        // Tried again below; the error could name the address.
      }
      if (attempt >= SEND_ATTEMPTS) {
        logger.warn("alert.not_sent", { check, attempts: attempt });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
  }

  function signal(url: string | undefined, check: string, body: string): void {
    if (url === undefined) return;
    const promise = post(url, check, body).finally(() => sending.delete(promise));
    sending.add(promise);
  }

  const problem = (code: string, kind: string): void => {
    signal(
      attentionUrl === undefined ? undefined : `${attentionUrl}/fail`,
      "attention",
      `${code} ${kind}`,
    );
  };

  async function beat(): Promise<void> {
    try {
      await db.query("select 1");
    } catch (error) {
      logger.error("worker.db_error", { error });
      return;
    }
    signal(workerUrl, "worker", "ok");
  }

  let timer: ReturnType<typeof setInterval> | undefined;
  if (workerUrl !== undefined) {
    void beat();
    timer = setInterval(() => void beat(), options.intervalMs ?? HEARTBEAT_MS);
  }

  return {
    jobDead(kind) {
      problem("job.dead", kind);
    },
    jobDone(kind, result) {
      if ((result?.over_limit ?? 0) > 0) problem("retention.over_limit", kind);
      else if (kind === "retention.purge") signal(attentionUrl, "attention", "ok");
    },
    async stop() {
      clearInterval(timer);
      await Promise.all(sending);
    },
  };
}
