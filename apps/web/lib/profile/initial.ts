// Task 4.7 (chapter 02, DEC88): the avatar's fallback is the first character of the display name,
// as the reader sees it: one grapheme (an Arabic letter with its marks, an emoji with its
// modifiers, a character outside the BMP), never half of a surrogate pair. Bidi and other
// invisible format characters are skipped (TC31). An empty result falls back to "؟".
const FORMAT_CHARACTER = /^\p{Cf}+$/u;

export function avatarInitial(displayName: string): string {
  const segments = new Intl.Segmenter("ar", { granularity: "grapheme" }).segment(
    displayName.normalize("NFC").trim(),
  );
  for (const { segment } of segments) {
    if (segment.trim() === "" || FORMAT_CHARACTER.test(segment)) continue;
    return segment.toLocaleUpperCase("ar");
  }
  return "؟";
}
