import type { RankSubmission } from "@/database/entities/rank-submission.entity";
import { permanentlyEligibleItems } from "../config/permanently-eligible-items";
import { normaliseEntityName } from "./normalise-entity-name";

/**
 * Returns the normalised names of permanently eligible items that were acquired in any approved submission.
 */
export function getPreviouslyEligibleItems(
  submissions: Pick<RankSubmission, "data" | "metadata">[],
): Set<string> {
  const previouslyEligibleItems = new Set<string>();

  for (const submission of submissions) {
    if (submission.metadata.status !== "Approved") {
      continue;
    }

    for (const [itemName, acquired] of Object.entries(submission.data.acquiredItems ?? {})) {
      const normalisedItemName = normaliseEntityName(itemName);

      if (acquired && permanentlyEligibleItems.has(normalisedItemName)) {
        previouslyEligibleItems.add(normalisedItemName);
      }
    }
  }

  return previouslyEligibleItems;
}
