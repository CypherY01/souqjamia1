// Task 4.7 (FR14, chapter 02, DEC54, DEC88): a member's avatar, round, or the first character
// of the display name when there is none or its public copies are not ready yet (TC75: a safe
// fallback). The image is decorative next to the name; alone (the profile header) it carries
// the name as its alternative text. No "use client": the server renders it.
import type { ImageSet } from "../../lib/media/public";
import { cx } from "../../lib/cx";
import { avatarInitial } from "../../lib/profile/initial";
import styles from "./Avatar.module.css";

export type AvatarSize = "sm" | "md" | "lg";

interface AvatarProps {
  name: string;
  image: ImageSet | null;
  size?: AvatarSize;
  /** True when the name is written next to it, so the avatar adds nothing for a screen reader. */
  decorative?: boolean;
  /**
   * Owner review 2 of m2 (item 4): the member's own new picture before its public copies exist, a
   * blob: URL of their tab (/account/profile only). Wins over image and the initial.
   */
  localSrc?: string | null;
}

const PIXELS: Record<AvatarSize, number> = { sm: 40, md: 64, lg: 112 };

export function Avatar({
  name,
  image,
  size = "md",
  decorative = false,
  localSrc = null,
}: AvatarProps) {
  const className = cx(styles.avatar, styles[size]);
  const pixels = PIXELS[size];
  if (localSrc !== null) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        className={cx(className, styles.image)}
        src={localSrc}
        width={pixels}
        height={pixels}
        alt={decorative ? "" : name}
        data-avatar-local=""
      />
    );
  }
  if (image === null) {
    return (
      <span
        className={cx(className, styles.initial)}
        {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": name })}
      >
        {avatarInitial(name)}
      </span>
    );
  }
  return (
    // The worker already made the sizes (w150, w600, DEC08): no next/image optimizer.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={cx(className, styles.image)}
      src={image.w150}
      srcSet={`${image.w150} 150w, ${image.w600} 600w`}
      sizes={`${String(pixels)}px`}
      width={pixels}
      height={pixels}
      alt={decorative ? "" : name}
      decoding="async"
    />
  );
}
