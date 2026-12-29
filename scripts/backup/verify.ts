// Task 8.2 (owner condition 2): opens the newest backup with a private key and reads it to its end,
// and the oldest and the newest image, without restoring or writing anything. The oldest image is
// the one that shows a change of keys without a full new copy. Required once before the site
// opens, then whenever the owner wants.
import { finished } from "node:stream/promises";
import { decryptBytes } from "./age.ts";
import { ask, askedVault, B2_VALUES } from "./ask.ts";
import { databaseFiles } from "./backup.ts";
import { totalRows } from "./dump.ts";
import { chooseBackup, readBackup } from "./restore.ts";
import type { Vault, VaultFile } from "./vault.ts";

const dayOf = (file: VaultFile): string => file.uploadedAt.toISOString().slice(0, 10);

/** The lines to show. Throws when the database or one of the two images does not open. */
export async function verifyBackup(vault: Vault, identity: string): Promise<string[]> {
  const files = (await vault.list()).filter((file) => !file.hidden);
  const file = chooseBackup(databaseFiles(files));
  const rows = await readBackup(await vault.get(file), identity, (plain) =>
    finished(plain.resume()),
  );
  const lines = [
    `Database of ${file.day}: opens and is complete (${String(rows.size)} tables, ${String(totalRows(rows))} rows).`,
  ];
  const images = files
    .filter((found) => found.name.startsWith("media/"))
    .sort((a, b) => a.uploadedAt.getTime() - b.uploadedAt.getTime());
  const ends = { oldest: images[0], newest: images.at(-1) };
  for (const [which, image] of Object.entries(ends)) {
    if (image === undefined) continue;
    const sealed = await vault.get(image);
    await decryptBytes(sealed, identity).catch((cause: unknown) => {
      throw new Error(
        `The ${which} image (${dayOf(image)}) does not open with this key. Take a full new copy: ops/runbooks/backup.md, section 3.`,
        { cause },
      );
    });
    lines.push(`The ${which} image (${dayOf(image)}): opens.`);
  }
  if (images.length === 0) lines.push("Images: none in the backup, so none was opened.");
  return [...lines, "OK"];
}

if (import.meta.main) {
  try {
    const values = await ask([...B2_VALUES, "privateKey"]);
    for (const line of await verifyBackup(askedVault(values), values.privateKey)) console.log(line);
  } catch (error) {
    console.error(`backup:verify: ${error instanceof Error ? error.message : "failed"}`);
    process.exitCode = 1;
  }
}
