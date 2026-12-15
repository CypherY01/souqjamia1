"use client";

// Owner review of 6.1 (item 1): an avatar image that fails to load (a public copy missing or not
// reachable) falls back to the initial, never the browser's broken-image icon. A load can fail
// before React hydrates, when no onError handler is attached yet: the ref callback then sees a
// finished image with no width (complete and naturalWidth 0) and switches at once.
import { useState } from "react";
import { cx } from "../../lib/cx";
import styles from "./Avatar.module.css";

interface AvatarImageProps {
  className: string;
  src: string;
  srcSet: string;
  sizes: string;
  pixels: number;
  alt: string;
  initial: string;
  decorative: boolean;
}

function broken(image: HTMLImageElement): boolean {
  return image.complete && image.naturalWidth === 0 && image.currentSrc !== "";
}

export function AvatarImage({
  className,
  src,
  srcSet,
  sizes,
  pixels,
  alt,
  initial,
  decorative,
}: AvatarImageProps) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span
        className={cx(className, styles.initial)}
        data-avatar-fallback=""
        {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": alt })}
      >
        {initial}
      </span>
    );
  }
  return (
    // The worker already made the sizes (w150, w600, DEC08): no next/image optimizer.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={(image) => {
        if (image !== null && broken(image)) setFailed(true);
      }}
      className={cx(className, styles.image)}
      src={src}
      srcSet={srcSet}
      sizes={sizes}
      width={pixels}
      height={pixels}
      alt={decorative ? "" : alt}
      decoding="async"
      onError={() => {
        setFailed(true);
      }}
    />
  );
}
