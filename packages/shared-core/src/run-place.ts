/**
 * A Task run's place among its Task's runs: the turn it belongs to and its
 * attempt within that turn, both 1-based.
 */
export type RunPlace = { turn: number; attempt: number };

/** Orders runs oldest first: by turn, then attempt. */
export function compareRunPlace(left: RunPlace, right: RunPlace): number {
  return left.turn - right.turn || left.attempt - right.attempt;
}

/** `turn 2 attempt 1`. */
export function formatRunPlace(place: RunPlace): string {
  return `turn ${String(place.turn)} attempt ${String(place.attempt)}`;
}
