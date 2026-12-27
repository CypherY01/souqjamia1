// Task m3 (DEC117): what every state of the panel shares: its own header above the content. The
// attribute hides the site's header and footer (globals.css).
import type { ReactNode } from "react";
import { AdminHeader } from "./AdminHeader";

export function AdminFrame({ children }: { children: ReactNode }) {
  return (
    <div data-admin-frame="">
      <AdminHeader />
      {children}
    </div>
  );
}
