// Task 8.2 (DEC120 b): the restore commands ask for their values at the terminal. Nothing typed is
// shown, and no value is an argument or a file, so none stays in the shell history or on the disk.
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { createB2Vault, type Vault } from "./vault.ts";

const isUrl = (value: string): boolean => URL.canParse(value);
const isText = (value: string): boolean => value !== "" && !/\s/.test(value);

/** Every value the commands know: what to call it, and what it must look like. */
const VALUES = {
  b2KeyId: ["B2 keyID (the restore key)", isText],
  b2Key: ["B2 applicationKey (the restore key)", isText],
  b2Bucket: ["B2 Bucket ID", isText],
  databaseUrl: ["New project: database address (postgresql://...)", isUrl],
  supabaseUrl: ["New project: Project URL (https://...)", isUrl],
  secretKey: ["New project: secret key (sb_secret_...)", isText],
  privateKey: [
    "Your private key (AGE-SECRET-KEY-1...)",
    (value: string) => /^AGE-SECRET-KEY-1[A-Z0-9]{58}$/.test(value.toUpperCase()),
  ],
} as const;

type Name = keyof typeof VALUES;

export async function ask<N extends Name>(names: readonly N[]): Promise<Record<N, string>> {
  const silent = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const terminal = createInterface({ input: process.stdin, output: silent, terminal: true });
  const answers = {} as Record<N, string>;
  console.log("Paste each value and press Enter. Nothing you paste is shown.");
  try {
    for (const name of names) {
      const [label, valid] = VALUES[name];
      for (;;) {
        process.stdout.write(`${label}: `);
        const value = await new Promise<string>((resolve) => {
          terminal.question("", (answer) => {
            resolve(answer.trim());
          });
        });
        if (valid(value)) {
          process.stdout.write("ok\n");
          answers[name] = name === "privateKey" ? value.toUpperCase() : value;
          break;
        }
        process.stdout.write("this does not look right, try again\n");
      }
    }
  } finally {
    terminal.close();
  }
  return answers;
}

export const B2_VALUES = ["b2KeyId", "b2Key", "b2Bucket"] as const;

export function askedVault(values: Record<(typeof B2_VALUES)[number], string>): Vault {
  return createB2Vault({ keyId: values.b2KeyId, key: values.b2Key, bucketId: values.b2Bucket });
}
