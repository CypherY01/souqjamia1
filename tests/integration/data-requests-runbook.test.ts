// Task 7.8 (DEC118 k, f): the two commands the owner pastes from ops/runbooks/data-requests.md
// still run on the current schema, return the member's own data only, and start the deletion of a
// banned member. Everything is rolled back.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { REPO_ROOT } from "../../scripts/local-supabase.ts";
import { closeDb, dbError, rolledBack } from "./_harness/db.ts";
import { signUpMember } from "./_harness/users.ts";

afterAll(closeDb);

const text = readFileSync(join(REPO_ROOT, "ops/runbooks/data-requests.md"), "utf8");

function command(name: string, email: string): string {
  const sql = new RegExp(`<!-- ${name}:start -->\\s*\`\`\`sql\\n([\\s\\S]*?)\`\`\``).exec(
    text,
  )?.[1];
  if (sql === undefined) throw new Error(`no ${name} command`);
  expect(sql.split("member@example.test")).toHaveLength(2);
  return sql.replace("member@example.test", email);
}

describe("DEC118 the data request commands", () => {
  it("the copy holds the member's data, and nothing for an unknown address", async () => {
    const member = await signUpMember();
    await rolledBack(async (client) => {
      const { rows } = await client.query<{ data: string }>(command("export", member.email));
      const data = JSON.parse(rows[0]?.data ?? "null") as Record<string, unknown>;
      expect(data.account).toMatchObject({ email: member.email, status: "active" });
      expect(data.policies).toHaveLength(2);
      expect(data.listings).toBeNull();
      const none = await client.query(command("export", "nobody@example.test"));
      expect(none.rows).toHaveLength(0);
    });
  });

  it("the deletion of a banned member starts once, hides the member and is audited", async () => {
    const member = await signUpMember();
    await rolledBack(async (client) => {
      await client.query("update public.account_control set status = 'banned' where user_id = $1", [
        member.id,
      ]);
      await client.query(command("delete", member.email));
      const { rows } = await client.query<{ requested: boolean; hidden: boolean; audits: number }>(
        `select c.deletion_requested_at is not null as requested, p.hidden_from_public as hidden,
                (select count(*)::int from app.audit_event e
                  where e.target_id = c.user_id and e.action = 'account.deletion_requested') as audits
           from public.account_control c join public.profile p on p.id = c.user_id
          where c.user_id = $1`,
        [member.id],
      );
      expect(rows[0]).toEqual({ requested: true, hidden: true, audits: 1 });
      await dbError(client, command("delete", member.email));
    });
  });

  it("DEC119 h the deletion refuses an account with a live management role", async () => {
    const [member, granter] = await Promise.all([signUpMember(), signUpMember()]);
    await rolledBack(async (client) => {
      await client.query(
        "insert into public.role_grant (user_id, role, granted_by, reason) values ($1, 'moderator', $2, 'اختبار')",
        [member.id, granter.id],
      );
      await client.query("savepoint s");
      await dbError(client, command("delete", member.email));
      await client.query("rollback to savepoint s");
      const { rows } = await client.query<{ at: Date | null }>(
        "select deletion_requested_at as at from public.account_control where user_id = $1",
        [member.id],
      );
      expect(rows).toEqual([{ at: null }]);
    });
  });
});
