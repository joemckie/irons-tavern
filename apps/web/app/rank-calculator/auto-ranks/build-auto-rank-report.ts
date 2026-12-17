import { withRequestContext } from "@/database/db";
import { OSRSAccount } from "@/database/entities/osrs-account";
import type { ItemCategory } from "@/app/schemas/items";
import { fetchNotableItems } from "../data-sources/fetch-notable-items";
import { getCaIdMap } from "../data-sources/fetch-player-details/get-combat-achievement-id-map";
import { getPreviouslyEligibleItems } from "../utils/get-previously-eligible-items";
import { getCombatAchievementTierThresholds } from "../data-sources/fetch-player-details/get-combat-achievement-tier-thresholds";
import { AutoRankRow, MatchedAccount, resolveAutoRankRows } from "./auto-rank-report";
import { fetchTempleGroupData } from "./data-sources/fetch-temple-group-data";
import { fetchGuildMembers } from "./data-sources/fetch-guild-members";
import { fetchClanMemberList } from "./data-sources/fetch-clan-member-list";
import { fetchWikiSyncData } from "./data-sources/fetch-wikisync-data";

/**
 * Loads every linked account. RSNs are matched in memory with `normaliseRsn`,
 * as the database only matches case-insensitively, not across spaces, underscores and hyphens.
 */
async function fetchMatchedAccounts(): Promise<MatchedAccount[]> {
  return withRequestContext(async (em) => {
    const accounts = await em.find(
      OSRSAccount,
      {},
      { populate: ["user", "draftRankSubmission", "rankSubmissions"] },
    );

    return accounts.map(
      ({ id, name, joinDate, rank, user, draftRankSubmission, rankSubmissions }) => ({
        id,
        name,
        joinDate,
        rank: rank ?? null,
        discordId: user.discordId,
        discordName: user.name,
        draftRankStructure: draftRankSubmission?.data.rankStructure ?? null,
        previouslyEligibleItems: getPreviouslyEligibleItems(rankSubmissions.getItems()),
      }),
    );
  });
}

/**
 * The combat achievement lookups return null on failure, which would otherwise be
 * indistinguishable from a member below the Easy tier. Fail the whole report instead.
 */
async function fetchKnownCombatAchievementIds() {
  const [caIdMap, tierThresholds] = await Promise.all([
    getCaIdMap(),
    getCombatAchievementTierThresholds(),
  ]);

  if (!caIdMap || Object.keys(caIdMap).length === 0 || !tierThresholds) {
    throw new Error("Unable to load combat achievement data from the wiki");
  }

  return new Set(Object.keys(caIdMap).map(Number));
}

export interface AutoRankReport {
  rows: AutoRankRow[];
  notableItems: [string, ItemCategory][];
}

export async function buildAutoRankReport(): Promise<AutoRankReport> {
  const [temple, clanMembers, guildMembers, accounts, notableItems, knownCombatAchievementIds] =
    await Promise.all([
      fetchTempleGroupData(),
      fetchClanMemberList(),
      fetchGuildMembers(),
      fetchMatchedAccounts(),
      fetchNotableItems(),
      fetchKnownCombatAchievementIds(),
    ]);

  const rows = await resolveAutoRankRows({
    temple,
    accounts,
    clanMembers,
    guildMembers,
    fetchWikiSync: (rsn) => fetchWikiSyncData(rsn),
    notableItems,
    knownCombatAchievementIds,
  });

  return { rows, notableItems };
}
