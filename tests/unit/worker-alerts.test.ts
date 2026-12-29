// Task 8.3 (OPS04, DEC121): the worker's signals to Healthchecks.io, against a fake one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { startAlerts, type AlertOptions, type Alerts } from "../../apps/worker/src/alerts.ts";

const WORKER = "https://checks.example.test/worker";
const ATTENTION = "https://checks.example.test/attention";

let alerts: Alerts | undefined;
afterEach(async () => {
  await alerts?.stop();
  alerts = undefined;
});

function start(options: Partial<AlertOptions> = {}, statuses: number[] = []) {
  const sent: [string, string][] = [];
  const logged: string[] = [];
  const record = (event: string, fields?: unknown) => {
    logged.push(`${event} ${JSON.stringify(fields)}`);
  };
  alerts = startAlerts({
    workerUrl: undefined,
    attentionUrl: ATTENTION,
    db: { query: () => Promise.resolve({ rows: [] }) } as unknown as AlertOptions["db"],
    logger: { info: record, warn: record, error: record },
    fetch: ((url: string, init: RequestInit) => {
      sent.push([url, init.body as string]);
      return Promise.resolve(new Response("OK", { status: statuses.shift() ?? 200 }));
    }) as typeof fetch,
    intervalMs: 5,
    pauseMs: 1,
    ...options,
  });
  return { alerts, sent, logged };
}

describe("OPS04 what needs the owner", () => {
  it("a dead job and a type over its limit are failures, with the code and the kind only", async () => {
    const { alerts: running, sent } = start();
    running.jobDead("email.send");
    running.jobDone("retention.purge", { deleted: 0, over_limit: 1 });
    running.jobDone("account.purge", { due: 40, deleted: 0, skipped: 0, over_limit: 1 });
    await running.stop();
    expect(sent).toEqual([
      [`${ATTENTION}/fail`, "job.dead email.send"],
      [`${ATTENTION}/fail`, "retention.over_limit retention.purge"],
      [`${ATTENTION}/fail`, "retention.over_limit account.purge"],
    ]);
  });

  it("only the clean daily run says that all is well", async () => {
    const { alerts: running, sent } = start();
    running.jobDone("media.cleanup", undefined);
    running.jobDone("account.purge", { due: 0, deleted: 0, skipped: 0, over_limit: 0 });
    running.jobDone("retention.purge", { deleted: 3, over_limit: 0 });
    await running.stop();
    expect(sent).toEqual([[ATTENTION, "ok"]]);
  });

  it("tries again, then logs without the address and never throws", async () => {
    const second = start({}, [500]);
    second.alerts.jobDead("a.b");
    await second.alerts.stop();
    expect(second.sent).toHaveLength(2);
    expect(second.logged).toEqual([]);

    const refused = start({}, [500, 500, 500]);
    refused.alerts.jobDead("a.b");
    await refused.alerts.stop();
    expect(refused.logged).toEqual(['alert.not_sent {"check":"attention","attempts":3}']);
  });

  it("without addresses (locally) nothing is sent", async () => {
    const { alerts: running, sent } = start({ attentionUrl: undefined });
    running.jobDead("a.b");
    running.jobDone("retention.purge", { deleted: 0, over_limit: 0 });
    await running.stop();
    expect(sent).toEqual([]);
  });
});

describe("OPS04 the worker is alive", () => {
  it("signals at once and again while the database answers", async () => {
    const { sent } = start({ workerUrl: WORKER });
    await vi.waitFor(() => {
      expect(sent.length).toBeGreaterThan(2);
    });
    expect(new Set(sent.map(([url]) => url))).toEqual(new Set([WORKER]));
  });

  it("stays silent while the database does not answer", async () => {
    const query = vi.fn(() => Promise.reject(new Error("down")));
    const { sent, logged } = start({
      workerUrl: WORKER,
      db: { query } as unknown as AlertOptions["db"],
    });
    await vi.waitFor(() => {
      expect(query.mock.calls.length).toBeGreaterThan(2);
    });
    expect(sent).toEqual([]);
    expect(logged[0]).toContain("worker.db_error");
  });
});
