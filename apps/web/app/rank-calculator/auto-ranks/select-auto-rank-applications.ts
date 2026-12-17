import type { Rank } from "@/config/enums";
import { StandardRank } from "@/config/ranks";
import type { AutoRankRow } from "./auto-rank-row";

export interface ApplicationHistory {
  /** `OSRSAccount.rank` */
  accountRank: Rank | null;
  hasPendingSubmission: boolean;
  /** Recalculated rank of the latest Standard submission */
  latestStandardSubmissionRank: Rank | null;
}

type ApplicationSkipReason =
  | "Not linked"
  | "Multiple linked accounts"
  | "History unavailable"
  | "Pending application"
  | "Already applied"
  | "Rank already held";

export type AutoRankApplicationCandidate = AutoRankRow &
  Required<Pick<AutoRankRow, "accountId" | "discordId" | "calculatedRank" | "verified">>;

export interface AutoRankApplicationSelection {
  candidates: AutoRankApplicationCandidate[];
  skipped: { rsn: string; reason: ApplicationSkipReason }[];
  /** `candidates.length > limit` */
  limitExceeded: boolean;
}

/**
 * Whether `held` is at least `target`. A held rank that isn't a Standard rank (e.g. staff)
 * counts as at least any rank.
 */
function isAtLeast(held: Rank | null | undefined, target: Rank): boolean {
  if (!held) {
    return false;
  }

  const parsedHeld = StandardRank.safeParse(held);
  if (!parsedHeld.success) {
    return true;
  }

  const parsedTarget = StandardRank.safeParse(target);
  if (!parsedTarget.success) {
    return false;
  }

  return (
    StandardRank.options.indexOf(parsedHeld.data) >= StandardRank.options.indexOf(parsedTarget.data)
  );
}

function getSkipReason(
  row: AutoRankRow,
  calculatedRank: Rank,
  history: ApplicationHistory | null | undefined,
  hasMultipleLinkedAccounts: boolean,
): ApplicationSkipReason | undefined {
  if (row.discordMatchedBy !== "Account" || !row.accountId || !row.discordId) {
    return "Not linked";
  }
  if (hasMultipleLinkedAccounts) {
    return "Multiple linked accounts";
  }
  if (!history) {
    return "History unavailable";
  }
  if (history.hasPendingSubmission) {
    return "Pending application";
  }
  if (isAtLeast(history.latestStandardSubmissionRank, calculatedRank)) {
    return "Already applied";
  }
  if (
    isAtLeast(row.currentRank, calculatedRank) ||
    isAtLeast(history.accountRank, calculatedRank)
  ) {
    return "Rank already held";
  }
  return undefined;
}

export function selectAutoRankApplications(
  rows: AutoRankRow[],
  history: Map<string, ApplicationHistory | null>,
  limit: number,
): AutoRankApplicationSelection {
  const candidates: AutoRankApplicationCandidate[] = [];
  const skipped: AutoRankApplicationSelection["skipped"] = [];

  const accountLinkCounts = new Map<string, number>();
  for (const { discordMatchedBy, discordId } of rows) {
    if (discordMatchedBy === "Account" && discordId) {
      accountLinkCounts.set(discordId, (accountLinkCounts.get(discordId) ?? 0) + 1);
    }
  }

  for (const row of rows) {
    const { calculatedRank, verified } = row;
    if (!row.isRankUp || !calculatedRank || !verified) {
      continue;
    }

    const reason = getSkipReason(
      row,
      calculatedRank,
      row.accountId ? history.get(row.accountId) : undefined,
      (accountLinkCounts.get(row.discordId ?? "") ?? 0) > 1,
    );
    if (reason) {
      skipped.push({ rsn: row.rsn, reason });
      continue;
    }

    candidates.push({
      ...row,
      accountId: row.accountId!,
      discordId: row.discordId!,
      calculatedRank,
      verified,
    });
  }

  return { candidates, skipped, limitExceeded: candidates.length > limit };
}
