import { normaliseEntityName } from "../utils/normalise-entity-name";

export const permanentlyEligibleItems: ReadonlySet<string> = new Set(
  ["Quest cape", "Music cape"].map(normaliseEntityName),
);
