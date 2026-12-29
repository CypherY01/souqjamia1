// Task 8.2 (owner condition 2): opens the newest backup with a private key and reads it to its end,
// without restoring it or writing it anywhere. Required once before the site opens, then whenever
// the owner wants.
import { finished } from "node:stream/promises";
import { ask, askedVault, B2_VALUES } from "./ask.ts";
import { databaseFiles } from "./backup.ts";
import { totalRows } from "./dump.ts";
import { chooseBackup, readBackup } from "./restore.ts";

try {
  const values = await ask([...B2_VALUES, "privateKey"]);
  const vault = askedVault(values);
  const file = chooseBackup(databaseFiles(await vault.list()).filter((found) => !found.hidden));
  const rows = await readBackup(await vault.get(file), values.privateKey, (plain) =>
    finished(plain.resume()),
  );
  console.log(
    `OK: the backup of ${file.day} opens and is complete (${String(rows.size)} tables, ${String(totalRows(rows))} rows).`,
  );
} catch (error) {
  console.error(`backup:verify: ${error instanceof Error ? error.message : "failed"}`);
  process.exitCode = 1;
}
