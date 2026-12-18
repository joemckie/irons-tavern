import { withRequestContext } from "@/database/db";
import { OSRSAccount } from "@/database/entities/osrs-account";
import type { ItemCategory } from "@/app/schemas/items";
import { fetchNotableItems } from "../data-sources/fetch-notable-items";
import { getCaIdMap } from "../data-sources/fetch-player-details/get-combat-achievement-id-map";
import { getPreviouslyEligibleItems } from "../utils/get-previously-eligible-items";
import { getCombatAchievementTierThresholds } from "../data-sources/fetch-player-details/get-combat-achievement-tier-thresholds";
import {
  AutoRankRow,
  MatchedAccount,
  resolveAutoRankRows,
  RuneProfileTimeLimitError,
} from "./auto-rank-report";
import { fetchTempleGroupData } from "./data-sources/fetch-temple-group-data";
import { fetchGuildMembers } from "./data-sources/fetch-guild-members";
import { fetchClanMemberList } from "./data-sources/fetch-clan-member-list";
import { requestRuneProfileProfile } from "../data-sources/fetch-player-details/fetch-runeprofile-profile";
import { createRateLimiter } from "../utils/create-rate-limiter";
import { serverConstants } from "@/config/constants.server";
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

    return accounts.map(({ id, name, rank, user, draftRankSubmission, rankSubmissions }) => ({
      id,
      name,
      rank: rank ?? null,
      discordId: user.discordId,
      discordName: user.name,
      draftRankStructure: draftRankSubmission?.data.rankStructure ?? null,
      previouslyEligibleItems: getPreviouslyEligibleItems(rankSubmissions.getItems()),
    }));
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

// Stay under RuneProfile's limits of 30/min without an API key and 120/min with one
const runeProfileRequestsPerMinute = serverConstants.runeProfile.apiKey ? 100 : 25;
/**
 * Both routes that build the report have a 300s limit. RuneProfile lookups stop starting after
 * this, so a long queue of them can't cut the report off. Members left are skipped with a reason.
 */
const runeProfileTimeBudgetMs = 200_000;

export async function buildAutoRankReport({
  onProgress,
}: {
  /** Called as each member is resolved */
  onProgress?: (completed: number, total: number) => void;
} = {}): Promise<AutoRankReport> {
  const runeProfileDeadline = Date.now() + runeProfileTimeBudgetMs;

  function assertRuneProfileTimeLeft() {
    if (Date.now() > runeProfileDeadline) {
      throw new RuneProfileTimeLimitError();
    }
  }

  const [temple, clanMembers, guildMembers, accounts, notableItems, knownCombatAchievementIds] =
    await Promise.all([
      fetchTempleGroupData(),
      fetchClanMemberList(),
      fetchGuildMembers(),
      fetchMatchedAccounts(),
      fetchNotableItems(),
      fetchKnownCombatAchievementIds(),
    ]);

  const limitRuneProfile = createRateLimiter(runeProfileRequestsPerMinute);

  const rows = await resolveAutoRankRows({
    temple,
    accounts,
    clanMembers,
    guildMembers,
    fetchWikiSync: (rsn) => fetchWikiSyncData(rsn),
    fetchRuneProfile: (rsn, { includeCombatAchievements }) => {
      assertRuneProfileTimeLeft();

      return requestRuneProfileProfile(rsn, {
        includeCombatAchievements,
        // Each request waits for the rate limiter, and the time limit is checked again once it starts
        schedule: (request) =>
          limitRuneProfile(() => {
            assertRuneProfileTimeLeft();

            return request();
          }),
      });
    },
    notableItems,
    knownCombatAchievementIds,
    onProgress,
  });

  return { rows, notableItems };
}
