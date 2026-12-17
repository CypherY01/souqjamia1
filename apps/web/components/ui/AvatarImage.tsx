"use client";

// Owner review of 6.1 (item 1) and of 6.2 (item 3): an avatar image never shows the browser's
// broken-image icon, not even for a moment. The initial is the base layer; the image lies over
// it, transparent until it has loaded, and is removed if it fails (a public copy missing, or a
// request that fails once, such as the first one after the local stack starts). A load can end
// before React hydrates, when no handler is attached yet: the ref callback reads the finished
// image (complete, with or without a width) and decides at once. Without JavaScript the initial
// stays (the root layout's <noscript> explains that the site needs it).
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

type LoadState = "loading" | "loaded" | "failed";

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
  const [state, setState] = useState<LoadState>("loading");
  return (
    <span
      className={cx(className, styles.initial, styles.stack)}
      data-avatar-fallback={state === "failed" ? "" : undefined}
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": alt })}
    >
      {initial}
      {state !== "failed" && (
        // The worker already made the sizes (w150, w600, DEC08): no next/image optimizer.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={(image) => {
            if (image === null || !image.complete || image.currentSrc === "") return;
            setState(image.naturalWidth > 0 ? "loaded" : "failed");
          }}
          className={cx(styles.image, styles.layer, state === "loading" && styles.pending)}
          src={src}
          srcSet={srcSet}
          sizes={sizes}
          width={pixels}
          height={pixels}
          // The name is on the frame (or the avatar is decorative): the image itself says nothing.
          alt={""}
          decoding="async"
          onLoad={() => {
            setState("loaded");
          }}
          onError={() => {
            setState("failed");
          }}
        />
      )}
    </span>
  );
}
