import type { AutoRankRow } from "./auto-rank-row";

/** One event per line (NDJSON) in the auto-rank report stream */
export type AutoRankStreamEvent =
  | { type: "progress"; completed: number; total: number }
  /** `verified` is left out, as it holds the full rank input and is not shown */
  | { type: "result"; rows: Omit<AutoRankRow, "verified">[] }
  | { type: "error" };
