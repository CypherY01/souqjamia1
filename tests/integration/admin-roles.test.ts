// Task 7.1 (plan/task-7.1.md, DEC109): the admin session and the role grants, with the real server
// code (lib/admin/roles.ts, lib/admin/session.ts, the staff guards) and the real database.
// FR54, FR77, DEC29, DEC38, DEC109, SEC02, RL12, API100, API101, API102, TC28, TC57, TC67, DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { grantRole, readRoleGrants, revokeRole } from "../../apps/web/lib/admin/roles.ts";
import { touchAdminSession } from "../../apps/web/lib/admin/session.ts";
import { requireMember } from "../../apps/web/lib/auth/guards.ts";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import { ApiError } from "../../apps/web/lib/http/errors.ts";
import { closeDb, dbPool, rolledBack, scalar } from "./_harness/db.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import { webDb } from "./_harness/web.ts";

const db = webDb();

interface Member {
  id: string;
  email: string;
  identity: Identity;
}

const members: string[] = [];

async function newMember(name?: string): Promise<Member> {
  const member = await signUpMember(name);
  const { identity } = await memberIdentity(member);
  members.push(member.id);
  return { id: member.id, email: member.email, identity };
}

/** The test's owner: the bootstrap's insert, under the same maintenance setting (DEC109 d). */
async function makeOwner(member: Member): Promise<void> {
  const client = await dbPool().connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.role_maintenance', 'on', true)");
    await client.query(
      `insert into public.role_grant (user_id, role, granted_by, reason)
       values ($1, 'owner', null, 'integration test owner')`,
      [member.id],
    );
    await client.query("commit");
  } finally {
    client.release();
  }
}

async function makeModerator(member: Member, owner: Member): Promise<void> {
  await dbPool().query(
    `insert into public.role_grant (user_id, role, granted_by, reason)
     values ($1, 'moderator', $2, 'integration test moderator')`,
    [member.id, owner.id],
  );
}

/** A copy of the identity whose last password entry is 10 minutes old (DEC38's window closed). */
function stale(identity: Identity): Identity {
  const old = Math.floor(Date.now() / 1000) - 600;
  return { ...identity, amr: identity.amr.map((entry) => ({ ...entry, timestamp: old })) };
}

function ctx(identity: Identity | null) {
  return { db, traceId: trace(), identity: () => Promise.resolve(identity) };
}

async function codeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ApiError) return error.code;
    throw error;
  }
  return "OK";
}

async function auditCount(action: string, target: string): Promise<string> {
  return scalar<string>(
    dbPool(),
    "select count(*)::text from app.audit_event where action = $1 and target_id = $2",
    [action, target],
  );
}

const SUSPEND =
  "update public.account_control set status = 'suspended', suspended_until = now() + interval '7 days' where user_id = $1";

afterAll(async () => {
  const client = await dbPool().connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.role_maintenance', 'on', true)");
    await client.query("delete from public.role_grant where user_id = any($1::uuid[])", [members]);
    await client.query("delete from app.admin_session where user_id = any($1::uuid[])", [members]);
    await client.query("commit");
  } finally {
    client.release();
  }
  await db.end();
  await closeDb();
});

beforeEach(async () => {
  await dbPool().query("delete from app.rate_limit_bucket where scope like 'RL12:%'");
});

describe("TC57 and DEC29: who may manage roles", () => {
  it("TC57 a moderator cannot read, grant or revoke roles", async () => {
    const owner = await newMember();
    const moderator = await newMember();
    const other = await newMember();
    await makeOwner(owner);
    await makeModerator(moderator, owner);
    expect(await codeOf(() => readRoleGrants(ctx(moderator.identity), null))).toBe("FORBIDDEN");
    expect(
      await codeOf(() =>
        grantRole(ctx(moderator.identity), other.id, "moderator", { reason: "سبب" }),
      ),
    ).toBe("FORBIDDEN");
    expect(
      await codeOf(() =>
        revokeRole(ctx(moderator.identity), moderator.id, "moderator", { reason: "سبب" }),
      ),
    ).toBe("FORBIDDEN");
  });

  it("TC57 a member without a role is FORBIDDEN and a guest UNAUTHENTICATED", async () => {
    const member = await newMember();
    expect(await codeOf(() => readRoleGrants(ctx(member.identity), null))).toBe("FORBIDDEN");
    expect(await codeOf(() => readRoleGrants(ctx(null), null))).toBe("UNAUTHENTICATED");
    expect(
      await codeOf(() => grantRole(ctx(null), member.id, "moderator", { reason: "سبب" })),
    ).toBe("UNAUTHENTICATED");
  });

  it("DEC77 app.role_grants(): a third party without the owner role is FORBIDDEN", async () => {
    const member = await newMember();
    const code = await rolledBack(async (client) => {
      await client.query("set local role souq_web");
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(member.identity.claims),
      ]);
      try {
        await client.query("select id from app.role_grants(null)");
        return "OK";
      } catch (error) {
        return (error as { message?: string }).message ?? "";
      }
    });
    expect(code).toBe("FORBIDDEN");
  });

  it("DEC77 app.role_grants(): a guest is UNAUTHENTICATED", async () => {
    const code = await rolledBack(async (client) => {
      await client.query("set local role souq_web");
      try {
        await client.query("select id from app.role_grants(null)");
        return "OK";
      } catch (error) {
        return (error as { message?: string }).message ?? "";
      }
    });
    expect(code).toBe("UNAUTHENTICATED");
  });
});

describe("API100 to API102: the owner's role grants", () => {
  it("API101 the owner grants the moderator role, with audit, notification and no email", async () => {
    const owner = await newMember("مالك تجريبي");
    const member = await newMember("مشرف تجريبي");
    await makeOwner(owner);
    const grant = await grantRole(ctx(owner.identity), member.id, "moderator", {
      reason: "  مشرف للتجربة  ",
    });
    expect(grant).toMatchObject({
      user_id: member.id,
      display_name: "مشرف تجريبي",
      role: "moderator",
      granted_by: owner.id,
      granted_by_name: "مالك تجريبي",
      revoked_at: null,
      reason: "مشرف للتجربة",
    });
    expect(await auditCount("role.grant", member.id)).toBe("1");
    expect(await auditCount("admin.session_started", owner.id)).toBe("1");
    expect(
      await scalar<string>(
        dbPool(),
        "select count(*)::text from public.notification where recipient_id = $1 and event_type = 'role.granted'",
        [member.id],
      ),
    ).toBe("1");
    const grants = await readRoleGrants(ctx(owner.identity), member.id);
    expect(grants.map((row) => row.id)).toEqual([grant.id]);
    const text = JSON.stringify(await readRoleGrants(ctx(owner.identity), null));
    expect(text).not.toContain(owner.email);
    expect(text).not.toContain(member.email);
  });

  it("API102 the owner revokes the moderator role with a reason, once", async () => {
    const owner = await newMember();
    const member = await newMember();
    await makeOwner(owner);
    await grantRole(ctx(owner.identity), member.id, "moderator", { reason: "تجربة" });
    await revokeRole(ctx(owner.identity), member.id, "moderator", { reason: "انتهت التجربة" });
    const [row] = await readRoleGrants(ctx(owner.identity), member.id);
    expect(row).toMatchObject({ revoked_by: owner.id, revoke_reason: "انتهت التجربة" });
    expect(row?.revoked_at).not.toBeNull();
    expect(await auditCount("role.revoke", member.id)).toBe("1");
    expect(
      await codeOf(() =>
        revokeRole(ctx(owner.identity), member.id, "moderator", { reason: "مرة ثانية" }),
      ),
    ).toBe("STATE_CONFLICT");
  });

  it("DEC109 e the owner role is never granted or revoked through the API", async () => {
    const owner = await newMember();
    const member = await newMember();
    await makeOwner(owner);
    expect(
      await codeOf(() => grantRole(ctx(owner.identity), member.id, "owner", { reason: "سبب" })),
    ).toBe("FORBIDDEN");
    expect(
      await codeOf(() => revokeRole(ctx(owner.identity), owner.id, "owner", { reason: "سبب" })),
    ).toBe("FORBIDDEN");
  });

  it("API101 refuses oneself, an unknown member, an inactive one and a repeated grant", async () => {
    const owner = await newMember();
    const member = await newMember();
    const suspended = await newMember();
    await makeOwner(owner);
    const reason = { reason: "سبب" };
    expect(await codeOf(() => grantRole(ctx(owner.identity), owner.id, "moderator", reason))).toBe(
      "SELF_ACTION",
    );
    expect(
      await codeOf(() => grantRole(ctx(owner.identity), randomUUID(), "moderator", reason)),
    ).toBe("NOT_FOUND");
    expect(
      await codeOf(() => grantRole(ctx(owner.identity), "not-a-uuid", "moderator", reason)),
    ).toBe("NOT_FOUND");
    await dbPool().query(SUSPEND, [suspended.id]);
    expect(
      await codeOf(() => grantRole(ctx(owner.identity), suspended.id, "moderator", reason)),
    ).toBe("VALIDATION_FAILED");
    await grantRole(ctx(owner.identity), member.id, "moderator", reason);
    expect(await codeOf(() => grantRole(ctx(owner.identity), member.id, "moderator", reason))).toBe(
      "STATE_CONFLICT",
    );
  });

  it("API101 a blank or too long reason is VALIDATION_FAILED on reason", async () => {
    const owner = await newMember();
    const member = await newMember();
    await makeOwner(owner);
    for (const reason of ["   ", "س".repeat(2001)]) {
      try {
        await grantRole(ctx(owner.identity), member.id, "moderator", { reason });
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).fieldErrors[0]?.field).toBe("reason");
      }
    }
  });

  it("RL12 the 61st admin write in a minute is RATE_LIMITED", async () => {
    const owner = await newMember();
    const member = await newMember();
    await makeOwner(owner);
    for (let i = 0; i < 30; i += 1) {
      await grantRole(ctx(owner.identity), member.id, "moderator", { reason: `منح ${String(i)}` });
      await revokeRole(ctx(owner.identity), member.id, "moderator", { reason: `سحب ${String(i)}` });
    }
    expect(
      await codeOf(() =>
        grantRole(ctx(owner.identity), member.id, "moderator", { reason: "الحادي والستون" }),
      ),
    ).toBe("RATE_LIMITED");
  });
});

describe("DEC38 and DEC109 c: the admin session", () => {
  it("TC28 an admin write without a password entry within 5 minutes is REAUTH_REQUIRED", async () => {
    const owner = await newMember();
    const member = await newMember();
    await makeOwner(owner);
    expect(
      await codeOf(() =>
        grantRole(ctx(stale(owner.identity)), member.id, "moderator", { reason: "سبب" }),
      ),
    ).toBe("REAUTH_REQUIRED");
  });

  it("DEC109 c an admin session does not start without a recent password entry", async () => {
    const owner = await newMember();
    await makeOwner(owner);
    expect(await codeOf(() => readRoleGrants(ctx(stale(owner.identity)), null))).toBe(
      "ADMIN_SESSION_EXPIRED",
    );
    // Within the window it starts, and then lives on without the password.
    await readRoleGrants(ctx(owner.identity), null);
    expect(await codeOf(() => readRoleGrants(ctx(stale(owner.identity)), null))).toBe("OK");
  });

  it("DEC38 the admin session ends after 30 minutes without an admin request", async () => {
    const owner = await newMember();
    await makeOwner(owner);
    await readRoleGrants(ctx(owner.identity), null);
    await dbPool().query(
      "update app.admin_session set last_seen_at = now() - interval '31 minutes' where user_id = $1",
      [owner.id],
    );
    expect(await codeOf(() => readRoleGrants(ctx(owner.identity), null))).toBe(
      "ADMIN_SESSION_EXPIRED",
    );
    expect(
      await scalar<string>(
        dbPool(),
        "select end_reason from app.admin_session where user_id = $1",
        [owner.id],
      ),
    ).toBe("idle");
    expect(await auditCount("admin.session_ended", owner.id)).toBe("1");
  });

  it("DEC38 the admin session ends 8 hours after its start, even when used", async () => {
    const owner = await newMember();
    await makeOwner(owner);
    await readRoleGrants(ctx(owner.identity), null);
    await dbPool().query(
      `update app.admin_session set started_at = now() - interval '8 hours 1 minute',
              last_seen_at = now() where user_id = $1`,
      [owner.id],
    );
    expect(await codeOf(() => readRoleGrants(ctx(owner.identity), null))).toBe(
      "ADMIN_SESSION_EXPIRED",
    );
    expect(
      await scalar<string>(
        dbPool(),
        "select end_reason from app.admin_session where user_id = $1",
        [owner.id],
      ),
    ).toBe("expired");
  });
});

describe("TC67: a change during a live session", () => {
  it("TC67 a revoked moderator loses the panel at the next request and stays a member", async () => {
    const owner = await newMember();
    const moderator = await newMember();
    await makeOwner(owner);
    await makeModerator(moderator, owner);
    const started = await db.withActor(moderator.identity.claims, trace(), (tx) =>
      touchAdminSession(tx, true),
    );
    expect(started.state).toBe("live");
    await revokeRole(ctx(owner.identity), moderator.id, "moderator", { reason: "سحب" });
    expect(
      await scalar<string>(
        dbPool(),
        "select end_reason from app.admin_session where user_id = $1",
        [moderator.id],
      ),
    ).toBe("role_revoked");
    expect(
      await codeOf(() =>
        db.withActor(moderator.identity.claims, trace(), (tx) => touchAdminSession(tx, true)),
      ),
    ).toBe("FORBIDDEN");
    expect(await codeOf(() => requireMember(ctx(moderator.identity), { db }))).toBe("OK");
  });

  it("TC67 a suspended owner is refused at the next request", async () => {
    const owner = await newMember();
    await makeOwner(owner);
    await readRoleGrants(ctx(owner.identity), null);
    await dbPool().query(SUSPEND, [owner.id]);
    expect(await codeOf(() => readRoleGrants(ctx(owner.identity), null))).toBe(
      "ACCOUNT_RESTRICTED",
    );
  });
});

describe("SEC02 and DEC109 d: the owner role in the database", () => {
  it("SEC02 role_grant_guard refuses an owner insert, an owner revocation and a delete", async () => {
    const owner = await newMember();
    const member = await newMember();
    await makeOwner(owner);
    const attempts = [
      `insert into public.role_grant (user_id, role, granted_by, reason)
       values ('${member.id}', 'owner', null, 'سبب')`,
      `update public.role_grant set revoked_at = now(), revoked_by = '${owner.id}',
              revoke_reason = 'سبب' where user_id = '${owner.id}' and role = 'owner'`,
      `delete from public.role_grant where user_id = '${owner.id}'`,
      `update public.role_grant set reason = 'غيره' where user_id = '${owner.id}'`,
    ];
    for (const sql of attempts) {
      const message = await rolledBack(async (client) => {
        try {
          await client.query(sql);
          return "OK";
        } catch (error) {
          return (error as Error).message;
        }
      });
      expect(message).toMatch(/^role_grant:/);
    }
  });

  it("SEC02 the owner bootstrap works once, for an existing active account only", async () => {
    const member = await newMember();
    const suspended = await newMember();
    await dbPool().query(SUSPEND, [suspended.id]);
    const results = await rolledBack(async (client) => {
      // A database without any owner grant, as before the first bootstrap.
      await client.query("select set_config('app.role_maintenance', 'on', true)");
      await client.query("delete from public.role_grant where role = 'owner'");
      await client.query("select set_config('app.role_maintenance', '', true)");
      const attempt = async (email: string): Promise<string> => {
        await client.query("savepoint attempt");
        try {
          await client.query("select app.bootstrap_owner($1)", [email]);
          await client.query("release savepoint attempt");
          return "OK";
        } catch (error) {
          await client.query("rollback to savepoint attempt");
          return (error as Error).message;
        }
      };
      const outcomes = [
        await attempt("nobody@souqjamia1.test"),
        await attempt(suspended.email),
        await attempt(member.email.toUpperCase()),
        await attempt(member.email),
      ];
      // Owner review of 7.1, item 1: the stored reason is the marker, never English text; the
      // panel shows «التهيئة الأولى للمالك» from packages/i18n.
      const reason = await scalar<string>(
        client,
        "select reason from public.role_grant where user_id = $1 and role = 'owner'",
        [member.id],
      );
      return [...outcomes, reason];
    });
    expect(results).toEqual([
      "NOT_FOUND",
      "ACCOUNT_RESTRICTED",
      "OK",
      "STATE_CONFLICT",
      "owner_bootstrap",
    ]);
  });

  it("SEC02 no server role may run the owner bootstrap", async () => {
    const granted = await scalar<string>(
      dbPool(),
      `select count(*)::text from (values ('souq_web'), ('souq_worker'), ('anon'),
              ('authenticated')) r(name)
        where has_function_privilege(r.name, 'app.bootstrap_owner(text)', 'execute')`,
    );
    expect(granted).toBe("0");
  });
});
