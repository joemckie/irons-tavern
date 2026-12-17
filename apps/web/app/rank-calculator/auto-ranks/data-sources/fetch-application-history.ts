import type { EntityManager } from "@mikro-orm/core";
import * as Sentry from "@sentry/nextjs";
import type { ItemCategory } from "@/app/schemas/items";
import type { Rank } from "@/config/enums";
import { OSRSAccount } from "@/database/entities/osrs-account";
import type { RankSubmission } from "@/database/entities/rank-submission.entity";
import { calculatePlayerRank } from "../../utils/calculators/calculate-player-rank";
import type { ApplicationHistory } from "../select-auto-rank-applications";

/**
 * Summarises an account's rank submissions for deciding whether to apply for a rank automatically.
 *
 * @returns `null` if the latest Standard submission's rank can't be recalculated
 * @internal
 */
export function summariseApplicationHistory(
  account: { rank: Rank | null; submissions: Pick<RankSubmission, "data" | "metadata">[] },
  notableItems: [string, ItemCategory][],
): ApplicationHistory | null {
  const hasPendingSubmission = account.submissions.some(
    ({ metadata }) => metadata.status === "Pending",
  );

  let latestStandard: Pick<RankSubmission, "data" | "metadata"> | undefined;
  for (const submission of account.submissions) {
    if (
      submission.data.rankStructure === "Standard" &&
      (!latestStandard ||
        submission.metadata.submittedAt.getTime() > latestStandard.metadata.submittedAt.getTime())
    ) {
      latestStandard = submission;
    }
  }

  let latestStandardSubmissionRank: Rank | null = null;
  if (latestStandard) {
    try {
      latestStandardSubmissionRank = calculatePlayerRank(latestStandard.data, notableItems).rank;
    } catch (error) {
      Sentry.captureException(error);
      return null;
    }
  }

  return { accountRank: account.rank, hasPendingSubmission, latestStandardSubmissionRank };
}

export async function fetchApplicationHistory(
  em: EntityManager,
  accountIds: string[],
  notableItems: [string, ItemCategory][],
): Promise<Map<string, ApplicationHistory | null>> {
  const accounts = await em.find(
    OSRSAccount,
    { id: { $in: accountIds } },
    { populate: ["rankSubmissions"] },
  );

  return new Map(
    accounts.map((account) => [
      account.id,
      summariseApplicationHistory(
        { rank: account.rank ?? null, submissions: account.rankSubmissions.getItems() },
        notableItems,
      ),
    ]),
  );
}
