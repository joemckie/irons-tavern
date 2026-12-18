import type { Rank } from "@/config/enums";
import { StandardRank } from "@/config/ranks";
import type { AutoRankRow } from "./auto-rank-row";

export interface ApplicationHistory {
  /** `OSRSAccount.rank` */
  accountRank: Rank | null;
  hasPendingSubmission: boolean;
}

type ApplicationSkipReason =
  | "Not linked"
  | "Multiple linked accounts"
  | "History unavailable"
  | "Pending application"
  | "Rank already held";

export type AutoRankApplicationCandidate = AutoRankRow &
  Required<Pick<AutoRankRow, "accountId" | "discordId" | "calculatedRank" | "verified">>;

interface SkippedApplication {
  rsn: string;
  reason: ApplicationSkipReason;
  /** Set for "Rank already held", so the response shows which rank blocked the application */
  ranks?: { inGame: Rank | null; account: Rank | null; calculated: Rank };
}

export interface AutoRankApplicationSelection {
  candidates: AutoRankApplicationCandidate[];
  skipped: SkippedApplication[];
  /** `candidates.length > limit` */
  limitExceeded: boolean;
}

/**
 * Whether `held` is a Standard rank at least as high as `target`. Any other held rank (e.g. from
 * another rank structure) doesn't count, as it says nothing about the Standard ladder.
 */
function isAtLeast(held: Rank | null | undefined, target: Rank): boolean {
  const parsedHeld = StandardRank.safeParse(held);
  if (!parsedHeld.success) {
    return false;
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
  history: ApplicationHistory | undefined,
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
  history: Map<string, ApplicationHistory>,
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
      skipped.push(
        reason === "Rank already held"
          ? {
              rsn: row.rsn,
              reason,
              ranks: {
                inGame: row.currentRank ?? null,
                account: history.get(row.accountId!)?.accountRank ?? null,
                calculated: calculatedRank,
              },
            }
          : { rsn: row.rsn, reason },
      );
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
