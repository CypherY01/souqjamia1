"use client";
// Task m3 (DEC117): while an address under /admin loads, the site's header and footer stay hidden
// (globals.css), so they never flash before the panel's own header. It depends on the address
// only, never on who asks: a member without a role then gets the 404 page with the site's header.
import { usePathname } from "next/navigation";
import { routes } from "../../lib/routes";

export function AdminLoadingMark() {
  const path = usePathname();
  return path === routes.admin.home || path.startsWith(`${routes.admin.home}/`) ? (
    <span hidden data-admin-loading="" />
  ) : null;
}
