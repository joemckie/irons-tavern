import type { EntityManager } from "@mikro-orm/core";
import type { Rank } from "@/config/enums";
import { OSRSAccount } from "@/database/entities/osrs-account";
import type { RankSubmission } from "@/database/entities/rank-submission.entity";
import type { ApplicationHistory } from "../select-auto-rank-applications";

/**
 * Summarises an account's rank submissions for deciding whether to apply for a rank automatically.
 *
 * @internal
 */
export function summariseApplicationHistory(account: {
  rank: Rank | null;
  submissions: Pick<RankSubmission, "metadata">[];
}): ApplicationHistory {
  return {
    accountRank: account.rank,
    hasPendingSubmission: account.submissions.some(({ metadata }) => metadata.status === "Pending"),
  };
}

export async function fetchApplicationHistory(
  em: EntityManager,
  accountIds: string[],
): Promise<Map<string, ApplicationHistory>> {
  const accounts = await em.find(
    OSRSAccount,
    { id: { $in: accountIds } },
    { populate: ["rankSubmissions"] },
  );

  return new Map(
    accounts.map((account) => [
      account.id,
      summariseApplicationHistory({
        rank: account.rank ?? null,
        submissions: account.rankSubmissions.getItems(),
      }),
    ]),
  );
}
