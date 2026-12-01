"use client";

// Task 4.6, «نشر طلب شراء» and «تعديل طلب الشراء» (plan/screens.md, FR26, FR27, UC08, DEC18,
// DEC87, owner item 8): one form, no draft in the browser.
//  - The budget is three choices: «بلا ميزانية محددة» (null), «مجاني» (0) and «مبلغ محدد» with its
//    amount in riyals (Western or Arabic-Indic digits, parseWantedBudget). Zero is never typed to
//    mean free: it is its own choice (plan/screens.md).
//  - The browser checks every field with the rules of @souq/domain first; the server decides
//    again. Field errors go to their field and focus moves to the first one.
//  - A new request is sent with an Idempotency-Key kept for the form (UC08: a retry after a lost
//    answer returns the same request). An edit sends the fields that changed with expected_version.
//  - STATE_CONFLICT, FORBIDDEN, NOT_FOUND, LIMIT_REACHED and RATE_LIMITED have their messages.
// One form with method="post" and a SubmitButton (task 4.0): nothing is sent before hydration.
import {
  BUDGET_KINDS,
  budgetKindOf,
  parseWantedBudget,
  parseWantedDescription,
  parseWantedTitle,
  WANTED_DESCRIPTION_MAX,
  WANTED_TITLE_MAX,
  type BudgetKind,
} from "@souq/domain";
import { formatDate, formatWait, t, type MessageKey } from "@souq/i18n";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { api, type ApiFailure } from "../../lib/client/api";
import { routes } from "../../lib/routes";
import { Alert } from "../ui/Alert";
import { LinkButton } from "../ui/Button";
import { AmountField, Checkbox, Select, TextField } from "../ui/Field";
import fieldStyles from "../ui/Field.module.css";
import { SubmitButton } from "../ui/SubmitButton";
import { TextArea } from "../ui/TextArea";
import styles from "./wanted.module.css";

export interface WantedCatalog {
  categories: readonly { id: string; label: string }[];
  points: readonly { id: string; label: string }[];
}

/** What the edit page needs of the requester's OwnerWanted. */
export interface EditableWanted {
  id: string;
  title: string;
  description: string;
  categoryId: string;
  locationId: string | null;
  budgetMinor: number | null;
  urgent: boolean;
  version: number;
}

type Field = "title" | "description" | "category_id" | "location_id" | "budget_minor";
type Errors = Partial<Record<Field, string>>;

const FIELD_ORDER: readonly Field[] = [
  "title",
  "category_id",
  "description",
  "location_id",
  "budget_minor",
];

const CONTROL_ID: Readonly<Record<Field, string>> = {
  title: "wanted-title",
  description: "wanted-description",
  category_id: "wanted-category",
  location_id: "wanted-location",
  budget_minor: "wanted-budget-none",
};

type Status =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "invalid" }
  | { kind: "published"; id: string; expiresAt: string }
  | { kind: "saved" }
  | { kind: "failed"; failure: ApiFailure };

interface Fields {
  title: string;
  description: string;
  categoryId: string;
  locationId: string;
  budgetKind: BudgetKind;
  amount: string;
  urgent: boolean;
}

interface Answer {
  id: string;
  version: number;
  expires_at: string;
}

function errorText(field: Field, code: string): string {
  const key = `wanted.form.errors.${field}.${code}`;
  try {
    return t(key as MessageKey);
  } catch {
    return t("wanted.form.errors.other");
  }
}

function amountText(halalas: number | null): string {
  if (halalas === null || halalas === 0) return "";
  const riyals = Math.trunc(halalas / 100);
  const rest = halalas % 100;
  return rest === 0 ? String(riyals) : `${String(riyals)}.${String(rest).padStart(2, "0")}`;
}

function failureText(failure: ApiFailure): string {
  switch (failure.code) {
    case "STATE_CONFLICT":
      return t("wanted.form.failure.conflict");
    case "FORBIDDEN":
      return t("wanted.form.failure.forbidden");
    case "NOT_FOUND":
      return t("wanted.form.failure.notFound");
    case "LIMIT_REACHED":
      return t("wanted.form.failure.limit");
    case "RATE_LIMITED":
      return t("wanted.form.failure.rateLimited", { wait: formatWait(failure.retryAfter ?? 60) });
    default:
      return t("wanted.form.failure.failed");
  }
}

function isField(name: string): name is Field {
  return (FIELD_ORDER as readonly string[]).includes(name);
}

export function WantedForm({
  catalog,
  wanted,
}: {
  catalog: WantedCatalog;
  /** The request to edit; none for a new one. */
  wanted?: EditableWanted;
}) {
  const editing = wanted !== undefined;
  const [fields, setFields] = useState<Fields>(() => ({
    title: wanted?.title ?? "",
    description: wanted?.description ?? "",
    categoryId: wanted?.categoryId ?? "",
    locationId: wanted?.locationId ?? "",
    budgetKind: budgetKindOf(wanted?.budgetMinor ?? null),
    amount: amountText(wanted?.budgetMinor ?? null),
    urgent: wanted?.urgent ?? false,
  }));
  const [version, setVersion] = useState(wanted?.version ?? 1);
  const [errors, setErrors] = useState<Errors>({});
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [focusId, setFocusId] = useState<string | null>(null);
  const keyRef = useRef<string | null>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const saved = useRef(wanted);

  useEffect(() => {
    if (focusId === null) return;
    document.getElementById(focusId)?.focus();
  }, [focusId]);

  function change(next: Partial<Fields>): void {
    setFields((current) => ({ ...current, ...next }));
  }

  function showErrors(next: Errors): void {
    setErrors(next);
    setStatus({ kind: "invalid" });
    const first = FIELD_ORDER.find((field) => next[field] !== undefined);
    if (first !== undefined) {
      setFocusId(
        first === "budget_minor" && fields.budgetKind === "amount"
          ? "wanted-amount"
          : CONTROL_ID[first],
      );
    }
  }

  function check(): { errors: Errors; budget: number | null } {
    const found: Errors = {};
    const title = parseWantedTitle(fields.title);
    if (!title.ok) found.title = errorText("title", title.error);
    const description = parseWantedDescription(fields.description);
    if (!description.ok) found.description = errorText("description", description.error);
    if (fields.categoryId === "") found.category_id = errorText("category_id", "required");
    const budget = parseWantedBudget(fields.budgetKind, fields.amount);
    if (!budget.ok) found.budget_minor = errorText("budget_minor", budget.error);
    return { errors: found, budget: budget.ok ? budget.budget : null };
  }

  function body(budget: number | null): Record<string, unknown> {
    const full = {
      title: fields.title,
      description: fields.description,
      category_id: fields.categoryId,
      location_id: fields.locationId === "" ? null : fields.locationId,
      budget_minor: budget,
      urgent: fields.urgent,
    };
    const before = saved.current;
    if (before === undefined) return full;
    // An edit sends what changed (WantedPatch), so an unchanged field keeps its stored value.
    const patch: Record<string, unknown> = {};
    if (full.title !== before.title) patch.title = full.title;
    if (full.description !== before.description) patch.description = full.description;
    if (full.category_id !== before.categoryId) patch.category_id = full.category_id;
    if (full.location_id !== before.locationId) patch.location_id = full.location_id;
    if (full.budget_minor !== before.budgetMinor) patch.budget_minor = full.budget_minor;
    if (full.urgent !== before.urgent) patch.urgent = full.urgent;
    return patch;
  }

  async function save(): Promise<void> {
    const checked = check();
    if (Object.keys(checked.errors).length > 0) {
      showErrors(checked.errors);
      return;
    }
    setStatus({ kind: "saving" });
    setErrors({});
    const payload = body(checked.budget);
    let result;
    if (wanted === undefined) {
      keyRef.current ??= crypto.randomUUID();
      result = await api.request<Answer>(routes.api.wanted, {
        body: payload,
        idempotencyKey: keyRef.current,
      });
    } else {
      result = await api.request<Answer>(routes.api.wantedItem(wanted.id), {
        method: "PATCH",
        body: { ...payload, expected_version: version },
      });
    }
    if (result.ok) {
      setFocusId(null);
      if (wanted === undefined) {
        keyRef.current = null;
        setStatus({ kind: "published", id: result.data.id, expiresAt: result.data.expires_at });
      } else {
        setVersion(result.data.version);
        saved.current = {
          ...wanted,
          title: fields.title,
          description: fields.description,
          categoryId: fields.categoryId,
          locationId: fields.locationId === "" ? null : fields.locationId,
          budgetMinor: checked.budget,
          urgent: fields.urgent,
        };
        setStatus({ kind: "saved" });
      }
      statusRef.current?.focus();
      return;
    }
    if (result.code === "IDEMPOTENCY_CONFLICT") keyRef.current = null;
    if (result.code === "VALIDATION_FAILED") {
      const next: Errors = {};
      for (const item of result.fieldErrors) {
        if (isField(item.field)) next[item.field] = errorText(item.field, item.code);
      }
      if (Object.keys(next).length > 0) {
        showErrors(next);
        return;
      }
    }
    setStatus({ kind: "failed", failure: result });
  }

  function onSubmit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (status.kind === "saving") return;
    void save();
  }

  if (status.kind === "published") {
    return (
      <div ref={statusRef} tabIndex={-1} className={styles.form}>
        <Alert variant="success" title={t("wanted.form.publishedTitle")} live>
          <p>{t("wanted.form.publishedBody", { date: formatDate(status.expiresAt) })}</p>
        </Alert>
        <div className={styles.formActions}>
          <LinkButton href={routes.wantedItem(status.id)}>{t("wanted.form.view")}</LinkButton>
          <LinkButton href={routes.account.wanted} variant="secondary">
            {t("wanted.form.mine")}
          </LinkButton>
        </div>
      </div>
    );
  }

  return (
    <form method="post" noValidate onSubmit={onSubmit} className={styles.form}>
      <TextField
        id="wanted-title"
        label={t("wanted.form.title")}
        hint={t("wanted.form.titleHint")}
        value={fields.title}
        onChange={(event) => {
          change({ title: event.target.value });
        }}
        maxChars={WANTED_TITLE_MAX}
        error={errors.title}
        autoComplete="off"
      />
      <Select
        id="wanted-category"
        label={t("wanted.form.category")}
        placeholder={t("wanted.form.categoryPlaceholder")}
        options={catalog.categories.map((category) => ({
          value: category.id,
          label: category.label,
        }))}
        value={fields.categoryId}
        onChange={(event) => {
          change({ categoryId: event.target.value });
        }}
        error={errors.category_id}
      />
      <TextArea
        id="wanted-description"
        label={t("wanted.form.description")}
        hint={t("wanted.form.descriptionHint")}
        value={fields.description}
        onChange={(event) => {
          change({ description: event.target.value });
        }}
        maxChars={WANTED_DESCRIPTION_MAX}
        rows={6}
        error={errors.description}
      />
      <Select
        id="wanted-location"
        label={t("wanted.form.location")}
        hint={t("wanted.form.locationHint")}
        placeholder={t("wanted.form.locationNone")}
        options={catalog.points.map((point) => ({ value: point.id, label: point.label }))}
        value={fields.locationId}
        onChange={(event) => {
          change({ locationId: event.target.value });
        }}
        error={errors.location_id}
        optional
      />
      <fieldset
        className={fieldStyles.fieldset}
        aria-describedby={
          errors.budget_minor !== undefined && fields.budgetKind !== "amount"
            ? "wanted-budget-hint wanted-budget-error"
            : "wanted-budget-hint"
        }
      >
        <legend className={fieldStyles.legend}>{t("wanted.form.budgetLegend")}</legend>
        <p id="wanted-budget-hint" className={fieldStyles.hint}>
          {t("wanted.form.budgetHint")}
        </p>
        {editing && (
          // DEC46, BR41 (task 5.5): changing or removing the budget cancels pending offers.
          <p className={fieldStyles.hint}>{t("wanted.form.budgetOffersNotice")}</p>
        )}
        {BUDGET_KINDS.map((kind) => (
          <div key={kind} className={fieldStyles.choice}>
            <input
              id={`wanted-budget-${kind}`}
              type="radio"
              name="budget-kind"
              value={kind}
              checked={fields.budgetKind === kind}
              onChange={() => {
                change({ budgetKind: kind });
              }}
            />
            <label htmlFor={`wanted-budget-${kind}`}>{t(`wanted.form.budgetKinds.${kind}`)}</label>
          </div>
        ))}
        {fields.budgetKind === "amount" && (
          <AmountField
            id="wanted-amount"
            label={t("wanted.form.amount")}
            hint={t("wanted.form.amountHint")}
            value={fields.amount}
            onChange={(event) => {
              change({ amount: event.target.value });
            }}
            error={errors.budget_minor}
          />
        )}
        {errors.budget_minor !== undefined && fields.budgetKind !== "amount" && (
          <p id="wanted-budget-error" className={fieldStyles.error}>
            {errors.budget_minor}
          </p>
        )}
      </fieldset>
      <Checkbox
        id="wanted-urgent"
        label={t("wanted.form.urgent")}
        checked={fields.urgent}
        onChange={(event) => {
          change({ urgent: event.target.checked });
        }}
      />
      <p className={styles.note}>{t("wanted.form.urgentHint")}</p>
      <div ref={statusRef} tabIndex={-1}>
        {status.kind === "invalid" && (
          <Alert variant="danger" title={t("wanted.form.failedTitle")} live>
            <p>{t("wanted.form.fixErrors")}</p>
          </Alert>
        )}
        {status.kind === "saved" && (
          <Alert variant="success" title={t("wanted.form.savedTitle")} live>
            <p>{t("wanted.form.savedBody")}</p>
          </Alert>
        )}
        {status.kind === "failed" && (
          <Alert variant="danger" title={t("wanted.form.failedTitle")} live>
            <p>{failureText(status.failure)}</p>
            {status.failure.code === "STATE_CONFLICT" && editing && (
              <p>
                <a href={routes.wantedEdit(wanted.id)}>{t("wanted.form.failure.refresh")}</a>
              </p>
            )}
          </Alert>
        )}
      </div>
      <div className={styles.formActions}>
        <SubmitButton
          loading={status.kind === "saving"}
          loadingLabel={editing ? t("wanted.form.saving") : t("wanted.form.submitting")}
        >
          {editing ? t("wanted.form.save") : t("wanted.form.submit")}
        </SubmitButton>
        {editing && (
          <LinkButton href={routes.wantedItem(wanted.id)} variant="secondary">
            {t("wanted.form.view")}
          </LinkButton>
        )}
        <LinkButton href={routes.account.wanted} variant="ghost">
          {t("wanted.form.back")}
        </LinkButton>
      </div>
    </form>
  );
}
