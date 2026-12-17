"use client";
// Task 6.2 (FR47, BR18, DEC16, DEC108, TC50, TC51): «قيّم البيعة» on the deal page, for a party of
// a completed deal who has not reviewed it, within 30 days of completion.
//  - The stars are a native radio group (ChoiceCards): arrow keys, "1 of 5", the number in words.
//  - The comment is optional, up to 500 characters (the field stops there, DEC103), plain text.
//  - One line before sending: no edit and no deletion afterwards, and when it shows (DEC108 a, h).
//  - One Idempotency-Key per form until it is saved: a retry after a lost answer is the same review.
//  - After the server's answer the page's server part is read again (router.refresh()).
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type SubmitEvent } from "react";
import { REVIEW_COMMENT_MAX, REVIEW_RATING_MAX, REVIEW_RATING_MIN } from "@souq/domain";
import { formatDate, t, type MessageKey } from "@souq/i18n";
import { api, type ApiFailure } from "../../lib/client/api";
import { routes } from "../../lib/routes";
import { ChoiceCards } from "../ui/ChoiceCards";
import { SubmitButton } from "../ui/SubmitButton";
import { TextArea } from "../ui/TextArea";
import styles from "./reviews.module.css";

export function reviewProblem(failure: ApiFailure): string {
  const field = failure.fieldErrors[0]?.field;
  switch (failure.code) {
    case "BAD_REQUEST":
    case "VALIDATION_FAILED":
      return field === "comment" ? t("reviews.error.comment") : t("reviews.error.rating");
    case "STATE_CONFLICT":
      return t("reviews.error.exists");
    case "DEADLINE_PASSED":
      return t("reviews.error.deadline");
    case "EMAIL_NOT_CONFIRMED":
    case "TERMS_NOT_ACKNOWLEDGED":
      return t("reviews.error.account");
    case "ACCOUNT_RESTRICTED":
    case "DELETION_PENDING":
      return t("reviews.error.restricted");
    case "NOT_FOUND":
    case "FORBIDDEN":
      return t("reviews.error.unavailable");
    default:
      return t("reviews.error.failed");
  }
}

const RATINGS: readonly string[] = Array.from(
  { length: REVIEW_RATING_MAX - REVIEW_RATING_MIN + 1 },
  (_, index) => String(REVIEW_RATING_MAX - index),
);

export interface ReviewFormProps {
  dealId: string;
  /** The last moment to review (30 days after completion). */
  deadline: string;
  /** Owner review of 6.2 (item 4): the other party reviewed already, so this one shows at once. */
  otherReviewed?: boolean;
  /** The /dev/ui gallery: no request. */
  preview?: boolean;
}

export function ReviewForm({
  dealId,
  deadline,
  otherReviewed = false,
  preview = false,
}: ReviewFormProps) {
  const router = useRouter();
  // Unique ids: the /dev/ui gallery shows the form twice.
  const uid = useId();
  const key = useRef<string | null>(null);
  const [rating, setRating] = useState("");
  const [comment, setComment] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (preview || sending) return;
    if (rating === "") {
      setProblem(t("reviews.form.chooseRating"));
      return;
    }
    key.current ??= crypto.randomUUID();
    setProblem(null);
    setSending(true);
    const result = await api.request(routes.api.dealReviews(dealId), {
      method: "POST",
      body: { rating: Number(rating), comment: comment.trim() === "" ? null : comment },
      idempotencyKey: key.current,
    });
    setSending(false);
    if (!result.ok) {
      setProblem(reviewProblem(result));
      // Another review exists or the window closed: the page shows the real state.
      if (result.code === "STATE_CONFLICT" || result.code === "DEADLINE_PASSED") router.refresh();
      return;
    }
    key.current = null;
    router.refresh();
  }

  return (
    <form
      method="post"
      className={styles.form}
      aria-labelledby={`${uid}-title`}
      onSubmit={(event) => void submit(event)}
      noValidate
    >
      <h2 id={`${uid}-title`}>{t("reviews.form.title")}</h2>
      <ChoiceCards
        name={`${uid}-rating`}
        legend={t("reviews.form.legend")}
        options={RATINGS.map((value) => ({
          value,
          label: t(`reviews.form.options.${value}` as MessageKey),
        }))}
        value={rating}
        onChange={(value) => {
          setRating(value);
          setProblem(null);
        }}
      />
      <TextArea
        id={`${uid}-comment`}
        name="comment"
        label={t("reviews.form.comment")}
        hint={t("reviews.form.commentHint")}
        maxChars={REVIEW_COMMENT_MAX}
        rows={4}
        optional
        value={comment}
        onChange={(event) => {
          setComment(event.target.value);
        }}
      />
      <p className={styles.muted}>
        {otherReviewed ? t("reviews.form.finalNow") : t("reviews.form.final")}
      </p>
      <p className={styles.muted}>{t("reviews.form.deadline", { date: formatDate(deadline) })}</p>
      {problem !== null && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
      <SubmitButton variant="primary" loading={sending} loadingLabel={t("reviews.form.working")}>
        {t("reviews.form.submit")}
      </SubmitButton>
    </form>
  );
}
