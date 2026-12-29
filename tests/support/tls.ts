// Task 8.3 (DEC121): certificates made at run time, so no private key is ever in the repository,
// and a small server that speaks the first messages of Postgres, with TLS, without it, or both.
// Node can sign but has no certificate maker, so the few DER structures are written here.
import { generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { createSecureContext, TLSSocket } from "node:tls";

function der(tag: number, ...parts: readonly Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const size =
    body.length < 128
      ? Buffer.from([body.length])
      : body.length < 256
        ? Buffer.from([0x81, body.length])
        : Buffer.from([0x82, body.length >> 8, body.length & 255]);
  return Buffer.concat([Buffer.from([tag]), size, body]);
}
const sequence = (...parts: readonly Buffer[]): Buffer => der(0x30, ...parts);
const oid = (hex: string): Buffer => der(0x06, Buffer.from(hex, "hex"));
const bits = (value: Buffer): Buffer => der(0x03, Buffer.from([0]), value);

const ECDSA_SHA256 = sequence(oid("2a8648ce3d040302"));
const COMMON_NAME = oid("550403");
const BASIC_CONSTRAINTS = oid("551d13");
const ALT_NAME = oid("551d11");

const nameOf = (cn: string): Buffer =>
  sequence(der(0x31, sequence(COMMON_NAME, der(0x0c, Buffer.from(cn)))));
const time = (value: Date): Buffer =>
  der(0x17, Buffer.from(`${value.toISOString().replaceAll(/[-:T]/g, "").slice(2, 14)}Z`));

export interface TestCa {
  readonly name: string;
  readonly key: KeyObject;
  readonly cert: string;
}

function certificate(options: {
  readonly subject: string;
  readonly issuer: string;
  readonly signer: KeyObject;
  readonly publicKey: KeyObject;
  readonly extension: Buffer;
}): string {
  const day = 86_400_000;
  const body = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.concat([Buffer.from([1]), randomBytes(8)])),
    ECDSA_SHA256,
    nameOf(options.issuer),
    sequence(time(new Date(Date.now() - day)), time(new Date(Date.now() + day))),
    nameOf(options.subject),
    options.publicKey.export({ type: "spki", format: "der" }),
    der(0xa3, sequence(options.extension)),
  );
  const whole = sequence(body, ECDSA_SHA256, bits(sign("sha256", body, options.signer)));
  const lines = whole.toString("base64").match(/.{1,64}/g) ?? [];
  return ["-----BEGIN CERTIFICATE-----", ...lines, "-----END CERTIFICATE-----", ""].join("\n");
}

export function newCa(name: string): TestCa {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const extension = sequence(
    BASIC_CONSTRAINTS,
    der(0x01, Buffer.from([255])),
    der(0x04, sequence(der(0x01, Buffer.from([255])))),
  );
  const cert = certificate({
    subject: name,
    issuer: name,
    signer: privateKey,
    publicKey,
    extension,
  });
  return { name, key: privateKey, cert };
}

export function serverCertificate(ca: TestCa, host: string): { key: string; cert: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const extension = sequence(ALT_NAME, der(0x04, sequence(der(0x82, Buffer.from(host)))));
  const cert = certificate({
    subject: host,
    issuer: ca.name,
    signer: ca.key,
    publicKey,
    extension,
  });
  return { key: privateKey.export({ type: "pkcs8", format: "pem" }), cert };
}

export interface FakePostgres {
  readonly port: number;
  /** Start messages (user and database names) that arrived without TLS. */
  readonly clear: () => number;
  /** Clients that finished the TLS handshake and were let in. */
  readonly entered: () => number;
  close(): Promise<void>;
}

const SSL_REQUEST = 80877103;
/** AuthenticationOk, then ReadyForQuery: idle. */
const WELCOME = Buffer.from("520000000800000000" + "5a0000000549", "hex");

/** `tls: null` answers like a Postgres without TLS. */
export async function fakePostgres(
  tls: { key: string; cert: string } | null,
): Promise<FakePostgres> {
  let clear = 0;
  let entered = 0;
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    socket.once("data", (first: Buffer) => {
      if (first.length !== 8 || first.readUInt32BE(4) !== SSL_REQUEST) {
        clear += 1;
        socket.write(WELCOME);
        return;
      }
      if (tls === null) {
        socket.write("N");
        return;
      }
      socket.write("S");
      const secure = new TLSSocket(socket, {
        isServer: true,
        secureContext: createSecureContext(tls),
      });
      secure.on("error", () => undefined);
      secure.once("data", () => {
        entered += 1;
        secure.write(WELCOME);
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    clear: () => clear,
    entered: () => entered,
    close: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}
