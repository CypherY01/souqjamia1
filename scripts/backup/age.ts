// Task 8.2 (DEC120 b): backups are encrypted with age to two public keys. Either private key alone
// opens them, and neither ever reaches a server: the owner keeps one in a password manager and one
// on paper. The files are standard age files, so the age command line tool opens them too.
import { Readable } from "node:stream";
import { Decrypter, Encrypter, generateX25519Identity, identityToRecipient } from "age-encryption";

export interface KeyPair {
  /** The private key. Never logged, stored or sent. */
  readonly identity: string;
  /** The public key: it only encrypts. */
  readonly recipient: string;
}

export async function newKeyPair(): Promise<KeyPair> {
  const identity = await generateX25519Identity();
  return { identity, recipient: await identityToRecipient(identity) };
}

/** Refuses anything but two different public keys, so losing one never loses the backups. */
export function assertRecipients(recipients: readonly string[]): void {
  if (recipients.some((key) => key.toUpperCase().includes("SECRET"))) {
    throw new Error("A private key was given where a public key (age1...) belongs.");
  }
  if (recipients.length !== 2 || recipients[0] === recipients[1]) {
    throw new Error("Two different public keys are required (DEC120 b).");
  }
}

function encrypter(recipients: readonly string[]): Encrypter {
  assertRecipients(recipients);
  const age = new Encrypter();
  for (const recipient of recipients) age.addRecipient(recipient);
  return age;
}

function decrypter(identity: string): Decrypter {
  const age = new Decrypter();
  age.addIdentity(identity);
  return age;
}

const toWeb = (stream: Readable) => Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>;
// unknown: Node and the DOM declare ReadableStream differently, and packages with either check this.
const fromWeb = (stream: unknown) =>
  Readable.fromWeb(stream as Parameters<typeof Readable.fromWeb>[0]);

export async function encryptStream(
  plain: Readable,
  recipients: readonly string[],
): Promise<Readable> {
  return fromWeb(await encrypter(recipients).encrypt(toWeb(plain)));
}

export async function decryptStream(sealed: Readable, identity: string): Promise<Readable> {
  return fromWeb(await decrypter(identity).decrypt(toWeb(sealed)));
}

export async function encryptBytes(
  plain: Uint8Array,
  recipients: readonly string[],
): Promise<Buffer> {
  return Buffer.from(await encrypter(recipients).encrypt(plain));
}

export async function decryptBytes(sealed: Uint8Array, identity: string): Promise<Buffer> {
  return Buffer.from(await decrypter(identity).decrypt(sealed));
}
