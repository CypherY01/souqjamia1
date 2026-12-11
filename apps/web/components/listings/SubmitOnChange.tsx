"use client";

// Owner, m2 note 2 and review item 9: a GET filter form applies a changed <select> at once, with
// the chosen values only in the URL (no ?category=&sort=). It renders an empty hidden span and
// listens on its form; without JavaScript the form's own submit button sends it, and the proxy
// drops the empty values (lib/http/clean-query.ts).
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useHydrated } from "../../lib/client/use-hydrated";

/** The form's action with its non-empty values, in order. */
export function cleanFormUrl(form: HTMLFormElement): string {
  const params = new URLSearchParams();
  for (const [name, value] of new FormData(form)) {
    if (typeof value === "string" && value.trim() !== "") params.append(name, value);
  }
  const action = new URL(form.action).pathname;
  const query = params.toString();
  return query === "" ? action : `${action}?${query}`;
}

export function SubmitOnChange() {
  const ref = useRef<HTMLSpanElement>(null);
  const hydrated = useHydrated();
  const router = useRouter();
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (form === null || form === undefined) return;
    const onChange = (event: Event) => {
      if (event.target instanceof HTMLSelectElement) router.push(cleanFormUrl(form));
    };
    const onSubmit = (event: SubmitEvent) => {
      event.preventDefault();
      router.push(cleanFormUrl(form));
    };
    form.addEventListener("change", onChange);
    form.addEventListener("submit", onSubmit);
    return () => {
      form.removeEventListener("change", onChange);
      form.removeEventListener("submit", onSubmit);
    };
  }, [router]);
  // data-submit-on-change: E2E waits for "ready" before changing a select; the CSS hides the
  // form's submit button once it is ready.
  return <span ref={ref} hidden data-submit-on-change={hydrated ? "ready" : "waiting"} />;
}
