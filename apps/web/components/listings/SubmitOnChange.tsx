"use client";

// Owner, m2 note 2: a GET filter form applies a changed <select> at once. It renders an empty
// hidden span and listens on its form; without JavaScript the form's own submit button does it.
import { useEffect, useRef } from "react";
import { useHydrated } from "../../lib/client/use-hydrated";

export function SubmitOnChange() {
  const ref = useRef<HTMLSpanElement>(null);
  const hydrated = useHydrated();
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (form === null || form === undefined) return;
    const onChange = (event: Event) => {
      if (event.target instanceof HTMLSelectElement) form.requestSubmit();
    };
    form.addEventListener("change", onChange);
    return () => {
      form.removeEventListener("change", onChange);
    };
  }, []);
  // data-submit-on-change: E2E waits for "ready" before changing a select.
  return <span ref={ref} hidden data-submit-on-change={hydrated ? "ready" : "waiting"} />;
}
