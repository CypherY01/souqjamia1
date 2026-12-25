// Owner review of 7.4 (item 5): Turnstile's «flexible» widget is at least 300 px wide. In a dialog
// at 360 the room is about 294 px, so the widget ran over the dialog's edge: there it takes the
// compact size (150 by 140 px). Outside a dialog nothing changes.
export const TURNSTILE_FLEXIBLE_MIN = 300;

export function turnstileSize(inDialog: boolean, room: number): "compact" | "flexible" {
  return inDialog && room < TURNSTILE_FLEXIBLE_MIN ? "compact" : "flexible";
}
