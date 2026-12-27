// Task m3 (DEC117 h): what a press on a ready example writes in the reason field.

/** Another example takes the place of an example; what the staff typed stays, with it after. */
export function withExample(value: string, example: string, examples: readonly string[]): string {
  const typed = value.trim();
  return typed === "" || examples.includes(typed) ? example : `${typed}\n${example}`;
}
