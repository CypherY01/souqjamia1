// Task m3 (DEC117 c): the welcome card is closed once per browser: a cookie, no table and no API.
// It holds no personal data and is read by the panel's pages only (Path=/admin).
export const WELCOME_COOKIE = "souq-admin-welcome";
const YEAR_SECONDS = 365 * 24 * 60 * 60;

export function welcomeClosedCookie(secure: boolean): string {
  return `${WELCOME_COOKIE}=closed; Path=/admin; Max-Age=${String(YEAR_SECONDS)}; SameSite=Lax${secure ? "; Secure" : ""}`;
}
