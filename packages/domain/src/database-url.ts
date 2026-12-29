// Task 8.3 (DEC121): how every server process and script connects to Postgres. A database that is
// not on this machine is reached over TLS only, with its certificate and its host name checked
// against the CA in DATABASE_CA_CERT (the certificate Supabase gives in Database Settings, a
// public value). Without that CA the process refuses to start: pg alone would connect in clear.
// The options of the address are dropped: pg lets `?sslmode=` in it win over the `ssl` object.
// No I/O and no dependency here; the caller gives the result to pg.

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLocalDatabase(databaseUrl: string): boolean {
  return LOCAL_HOSTS.has(new URL(databaseUrl).hostname);
}

/** A PEM value as dashboards keep it: with real line breaks, or with the two characters \n. */
export function parseCaCert(value: string | undefined): string | null {
  const pem = (value ?? "").replaceAll("\\n", "\n").trim();
  return /^-----BEGIN CERTIFICATE-----\s[\s\S]+\s-----END CERTIFICATE-----$/.test(pem)
    ? `${pem}\n`
    : null;
}

/** Whether these two settings may be used together (an address that is no URL is refused elsewhere). */
export function databaseTlsReady(databaseUrl: string, caCert: string | undefined): boolean {
  if (!URL.canParse(databaseUrl) || new URL(databaseUrl).hostname === "") return true;
  return isLocalDatabase(databaseUrl) || parseCaCert(caCert) !== null;
}

export class DatabaseTlsError extends Error {
  override name = "DatabaseTlsError";
  readonly code = "DATABASE_TLS";
}

export interface DatabaseConnection {
  readonly connectionString: string;
  readonly ssl?: { readonly ca: string; readonly rejectUnauthorized: true };
}

/** What to give to pg.Pool or pg.Client. Throws for a hosted database without its CA. */
export function databaseConnection(
  databaseUrl: string,
  caCert: string | undefined,
): DatabaseConnection {
  const url = new URL(databaseUrl);
  // `?host=` would send the connection somewhere else than the address says.
  if (url.searchParams.has("host") || url.searchParams.has("hostaddr")) {
    throw new DatabaseTlsError("The database address must not have a host option.");
  }
  if (isLocalDatabase(databaseUrl)) return { connectionString: databaseUrl };
  const ca = parseCaCert(caCert);
  if (ca === null) {
    throw new DatabaseTlsError("A hosted database needs its certificate in DATABASE_CA_CERT.");
  }
  url.search = "";
  return { connectionString: url.toString(), ssl: { ca, rejectUnauthorized: true } };
}
