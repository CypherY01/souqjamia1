// Task 4.6: wanted requests with the real server code (lib/wanted/*.ts) as souq_web, and fixtures
// written directly as postgres so a test controls their state and time (BR37's 30 and 60 days,
// DEC101:
// the clock is the database's now(), so a fixture moves created_at and expires_at back instead).
import { randomUUID } from "node:crypto";
import { WANTED_INITIAL_DAYS, type WantedFilters } from "@souq/domain";
import type { Identity } from "../../../apps/web/lib/auth/identity.ts";
import type { AppDb } from "../../../apps/web/lib/db/app-client.ts";
import {
  createWanted,
  myWantedRequest,
  readMyWanted,
  transitionWanted,
  updateWanted,
  type MyWantedContext,
  type OwnerWantedPage,
} from "../../../apps/web/lib/wanted/manage.ts";
import {
  readPublicWanted,
  searchWanted,
  type WantedPage,
} from "../../../apps/web/lib/wanted/public.ts";
import { jsonRequest, outcome, type Outcome } from "./auth-flow.ts";
import { dbPool, scalar } from "./db.ts";
import { categoryId } from "./listings.ts";
import { readContext, TEST_APP_SECRET } from "./market.ts";
import { trace } from "./storage.ts";

export function wantedContext(db: AppDb, identity: Identity | null): MyWantedContext {
  return {
    db,
    appSecret: TEST_APP_SECRET,
    traceId: trace(),
    identity: () => Promise.resolve(identity),
  };
}

export async function wantedBody(
  overrides: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  return {
    title: "مطلوب آلة حاسبة",
    description: "أبحث عن آلة حاسبة علمية بحالة جيدة.",
    category_id: await categoryId(),
    budget_minor: null,
    urgent: false,
    ...overrides,
  };
}

/** API045: 201 or 200 with the request, or the contract error. */
export function createOutcome(
  db: AppDb,
  identity: Identity | null,
  body: unknown,
  key: string | null = randomUUID(),
): Promise<Outcome> {
  return outcome(async () => {
    const request = jsonRequest("/api/wanted", body);
    if (key !== null) request.headers.set("idempotency-key", key);
    const result = await createWanted(request, wantedContext(db, identity));
    return Response.json({ data: result.wanted }, { status: result.created ? 201 : 200 });
  });
}

/** API046: 200 with the request, or the contract error. */
export function editWantedOutcome(
  db: AppDb,
  identity: Identity | null,
  id: string,
  body: unknown,
): Promise<Outcome> {
  return outcome(async () => {
    const request = new Request(jsonRequest(`/api/wanted/${id}`, body), { method: "PATCH" });
    return Response.json({ data: await updateWanted(request, id, wantedContext(db, identity)) });
  });
}

/** API047: 200 with the request, or the contract error. */
export function transitionWantedOutcome(
  db: AppDb,
  identity: Identity | null,
  id: string,
  body: unknown,
): Promise<Outcome> {
  return outcome(async () =>
    Response.json({
      data: await transitionWanted(
        jsonRequest(`/api/wanted/${id}/transition`, body),
        id,
        wantedContext(db, identity),
      ),
    }),
  );
}

/** API044 as the route reads its query. async: a bad query rejects instead of throwing. */
export async function myWanted(
  db: AppDb,
  identity: Identity | null,
  query: Record<string, string> = {},
): Promise<OwnerWantedPage> {
  return readMyWanted(wantedContext(db, identity), myWantedRequest(new URLSearchParams(query)));
}

export function wantedFilters(overrides: Partial<WantedFilters> = {}): WantedFilters {
  return { q: null, category: null, urgent: null, ...overrides };
}

export function searchWantedAs(
  db: AppDb,
  filters: WantedFilters,
  claims: Readonly<Record<string, unknown>> | null = null,
  cursor: string | null = null,
  limit = 50,
): Promise<WantedPage> {
  return searchWanted(readContext(db, claims), filters, cursor, limit);
}

export function publicWanted(
  db: AppDb,
  id: string,
  claims: Readonly<Record<string, unknown>> | null = null,
) {
  return readPublicWanted(readContext(db, claims), id);
}

export interface FixtureWanted {
  title?: string;
  description?: string;
  budgetMinor?: number | null;
  urgent?: boolean;
  status?: "active" | "found" | "closed";
  hidden?: boolean;
  /** Days before now the request was created (0 by default). */
  ageDays?: number;
  /** Days after creation of its end (30 by default, DEC101; at most 60, CHECK wanted_lifetime). */
  expiresAfterDays?: number;
  /** Days after creation of its first closure (found and closed only; the age by default). */
  firstClosedAfterDays?: number;
  reopenCount?: 0 | 1;
}

/** One request of the member, written as postgres with all its lifecycle columns. Returns its id. */
export async function fixtureWanted(
  requesterId: string,
  item: FixtureWanted = {},
): Promise<string> {
  const status = item.status ?? "active";
  const age = item.ageDays ?? 0;
  const firstClosed = item.firstClosedAfterDays ?? age;
  return scalar<string>(
    dbPool(),
    `insert into public.wanted_request
       (requester_id, category_id, title, description, budget_minor, urgent, status, closed_reason,
        first_closed_at, closed_at, reopen_count, expires_at, moderation_hidden_at, created_at,
        updated_at)
     select $1, $2, $3, $4, $5, $6, $7::public.wanted_status,
            case when $7 = 'closed' then 'owner'::public.wanted_closed_reason end,
            case when $7 <> 'active' or $12 = 1 then c.created + make_interval(secs => $10::double precision * 86400) end,
            case when $7 <> 'active' then c.created + make_interval(secs => $10::double precision * 86400) end,
            $12, c.created + make_interval(secs => $9::double precision * 86400),
            case when $8 then now() end, c.created, c.created
       from (select now() - make_interval(secs => $11::double precision * 86400) as created) c
     returning id::text`,
    [
      requesterId,
      await categoryId(),
      item.title ?? "طلب شراء تجريبي",
      item.description ?? "وصف تجريبي لطلب شراء في الاختبار.",
      item.budgetMinor === undefined ? null : item.budgetMinor,
      item.urgent ?? false,
      status,
      item.hidden ?? false,
      item.expiresAfterDays ?? WANTED_INITIAL_DAYS,
      firstClosed,
      age,
      item.reopenCount ?? 0,
    ],
  );
}

/** The request as postgres stores it (the worker may not have run). */
export async function wantedRow(id: string): Promise<Record<string, unknown>> {
  const result = await dbPool().query<Record<string, unknown>>(
    `select status::text as status, closed_reason::text as closed_reason, first_closed_at,
            closed_at, reopen_count, expires_at, version, title, budget_minor, urgent, created_at,
            updated_at
       from public.wanted_request where id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error(`no wanted request ${id}`);
  return row;
}

/** Lets a member edit again within the hour (DEC87 counts every successful edit). */
export async function resetDec87(memberId: string): Promise<void> {
  await dbPool().query(
    `delete from app.rate_limit_bucket
      where scope = 'DEC87:hour' and key_hash = sha256(convert_to($1::text, 'UTF8'))`,
    [memberId],
  );
}

/** Takes the members' active requests out of the local list (afterAll). */
export async function closeWantedOf(memberIds: readonly string[]): Promise<void> {
  await dbPool().query(
    `update public.wanted_request
        set status = 'closed', closed_reason = 'owner', closed_at = greatest(now(), created_at),
            first_closed_at = coalesce(first_closed_at, greatest(now(), created_at))
      where requester_id = any($1::uuid[]) and status = 'active'`,
    [memberIds],
  );
}
