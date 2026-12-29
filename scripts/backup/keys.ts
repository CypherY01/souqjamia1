// Task 8.2 (DEC120 b): prints two new key pairs. The owner runs it in a terminal of their own, never
// inside a chat or a recorded session, and copies the private keys to their two places.
import { newKeyPair } from "./age.ts";

for (const [place, name] of [
  ["password manager", "BACKUP_PUBLIC_KEY_1"],
  ["paper", "BACKUP_PUBLIC_KEY_2"],
] as const) {
  const pair = await newKeyPair();
  console.log(`\n${name} (public, for GitHub):\n  ${pair.recipient}`);
  console.log(`Its private key (secret, for the ${place} only):\n  ${pair.identity}`);
}
console.log("\nClose this window after you have saved them. Nothing was written to a file.");
