// Task 8.3 (OPS04, DEC121): tells the owner through Healthchecks.io, one service and one mailbox.
// Two checks there:
//  - "worker": a signal every five minutes while the worker runs and its database answers. No
//    signal for fifteen minutes, and Healthchecks writes to the owner. The worker also opens the
//    site now and then, and a site that does not answer twice is a failure signal at once. How
//    often is SITE_CHECK_MINUTES: on Railway Free each look wakes the site, so it is hourly there.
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
/** A site that slept can take this long to answer. */
const SITE_TIMEOUT_MS = 30_000;
const SITE_PAUSE_MS = 30_000;

export interface SiteTarget {
  readonly origin: string;
  readonly probeToken: string;
  readonly everyMs: number;
}

export interface AlertOptions {
  readonly workerUrl: string | undefined;
  readonly attentionUrl: string | undefined;
  readonly db: Queryable;
  /** The site to look at; undefined locally. */
  readonly site?: SiteTarget | undefined;
  readonly logger?: Logger;
  readonly fetch?: typeof fetch;
  readonly intervalMs?: number;
  readonly pauseMs?: number;
  readonly sitePauseMs?: number;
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

  /** Whether the site answers and reaches its database (API106). Asked twice: one that sleeps
   *  (Railway Free) can refuse the request that wakes it. */
  async function siteAnswers(target: SiteTarget): Promise<boolean> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const answer = await send(new URL("/readyz", target.origin).href, {
          headers: { "x-probe-token": target.probeToken },
          signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(SITE_TIMEOUT_MS)]),
        });
        await answer.body?.cancel();
        if (answer.ok) return true;
      } catch {
        // Asked once more below.
      }
      if (attempt >= 2 || stopping.signal.aborted) return false;
      await new Promise((resolve) => {
        // unref: a worker that stops does not wait for the second look.
        setTimeout(resolve, options.sitePauseMs ?? SITE_PAUSE_MS).unref();
      });
    }
  }

  const stopping = new AbortController();
  const intervalMs = options.intervalMs ?? HEARTBEAT_MS;
  let siteDown = false;
  // The first look is one interval after the start: both services are often deployed together.
  let siteCheckedAt = performance.now();

  async function beat(): Promise<void> {
    try {
      await db.query("select 1");
    } catch (error) {
      logger.error("worker.db_error", { error });
      return;
    }
    const { site } = options;
    // While it is down it is asked at every beat, so that its return is noticed soon.
    // Half an interval of slack, or a beat that comes a moment early would skip a look.
    const due = performance.now() - siteCheckedAt >= (site?.everyMs ?? 0) - intervalMs / 2;
    if (site !== undefined && (siteDown || due)) {
      siteCheckedAt = performance.now();
      siteDown = !(await siteAnswers(site));
      if (siteDown) logger.error("site.down");
    }
    // stop() may have come during the look: a site stopped with its worker is no alarm.
    if (stopping.signal.aborted) return;
    if (siteDown && workerUrl !== undefined) signal(`${workerUrl}/fail`, "worker", "site.down");
    else signal(workerUrl, "worker", "ok");
  }

  let beating = false;
  const tick = (): void => {
    if (beating) return;
    beating = true;
    void beat().finally(() => {
      beating = false;
    });
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  if (workerUrl !== undefined) {
    tick();
    timer = setInterval(tick, intervalMs);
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
      stopping.abort();
      clearInterval(timer);
      await Promise.all(sending);
    },
  };
}
