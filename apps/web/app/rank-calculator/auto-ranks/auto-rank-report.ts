import * as Sentry from "@sentry/nextjs";
import type { Rank } from "@/config/enums";
import { StandardRank } from "@/config/ranks";
import type { ItemCategory } from "@/app/schemas/items";
import type { RankStructure } from "@/app/schemas/rank-calculator";
import type { GroupCollectionLogMember, MemberInfo } from "@/app/schemas/temple-api";
import type { WikiSyncResponse } from "@/app/schemas/wiki";
import { calculatePlayerRank } from "../utils/calculators/calculate-player-rank";
import { isRankUp } from "../utils/is-rank-up";
import { mapWithConcurrency } from "../utils/map-with-concurrency";
import { assertNotableItemPoints } from "./assert-notable-item-points";
import { buildVerifiedRankInput } from "./build-verified-rank-input";
import type { TempleGroupData } from "./data-sources/fetch-temple-group-data";
import { AutoRankRow, ClanListMember, GuildMember, SkipReason } from "./auto-rank-row";
import { normaliseRsn } from "./normalise-rsn";
import type { RuneProfileProfile } from "../data-sources/fetch-player-details/fetch-runeprofile-profile";

export { type AutoRankRow, type ClanListMember, type GuildMember } from "./auto-rank-row";

export interface MatchedAccount {
  /** The `OSRSAccount.id` */
  id: string;
  name: string;
  rank: Rank | null;
  discordId: string;
  discordName: string;
  draftRankStructure: RankStructure | null;
  previouslyEligibleItems: Set<string>;
}

/**
 * Thrown by `fetchRuneProfile` once the report has spent its RuneProfile time budget,
 * so the report finishes inside the function's time limit.
 */
export class RuneProfileTimeLimitError extends Error {
  constructor() {
    super("RuneProfile time limit reached");
    this.name = "RuneProfileTimeLimitError";
  }
}

// WikiSync rate limits bursts (429s seen at 10 concurrent requests)
const wikiSyncConcurrency = 5;

interface GroupMember {
  key: string;
  rsn: string;
  memberInfo?: MemberInfo;
  collectionLogMember?: GroupCollectionLogMember;
}

function collectGroupMembers({ members, collectionLog }: TempleGroupData) {
  const groupMembers = new Map<string, GroupMember>();

  for (const [rsn, memberInfo] of Object.entries(members)) {
    groupMembers.set(normaliseRsn(rsn), { key: normaliseRsn(rsn), rsn, memberInfo });
  }

  for (const collectionLogMember of collectionLog.members) {
    const key = normaliseRsn(collectionLogMember.player);
    const existing = groupMembers.get(key);

    groupMembers.set(key, {
      key,
      memberInfo: existing?.memberInfo,
      collectionLogMember,
      rsn:
        collectionLogMember.player_name_with_capitalization ??
        existing?.rsn ??
        collectionLogMember.player,
    });
  }

  return [...groupMembers.values()];
}

function indexClanMembers(clanMembers: ClanListMember[]) {
  return new Map(clanMembers.map((member) => [normaliseRsn(member.rsn), member]));
}

/**
 * Matches an account name to an RSN. Only case is ignored, as with the `osrs_account.name`
 * column: spaces, underscores and hyphens make different names.
 */
function accountNameKey(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Removes a trailing aside from a nickname, e.g. "Iron Tyson (Tyson)" -> "Iron Tyson".
 */
function stripNicknameAside(nick: string): string {
  return nick.replace(/\s*\([^()]*\)\s*$/, "");
}

/**
 * Indexes guild members by nickname, leaving out any nickname shared by more than one member.
 * Nicknames may be "<rsn>" or "<rsn> (aside)".
 */
function indexGuildMembersByNickname(guildMembers: GuildMember[]) {
  const byNickname = new Map<string, GuildMember | null>();

  for (const member of guildMembers) {
    if (!member.nick) {
      continue;
    }

    const key = normaliseRsn(stripNicknameAside(member.nick));

    byNickname.set(key, byNickname.has(key) ? null : member);
  }

  return byNickname;
}

function groupAccountsByRsn(accounts: MatchedAccount[]) {
  return accounts.reduce((acc, account) => {
    const key = accountNameKey(account.name);

    acc.set(key, [...(acc.get(key) ?? []), account]);

    return acc;
  }, new Map<string, MatchedAccount[]>());
}

function skip(row: AutoRankRow, skipReason: SkipReason): AutoRankRow {
  return { ...row, skipReason };
}

export async function resolveAutoRankRows({
  temple,
  accounts,
  clanMembers,
  guildMembers,
  fetchWikiSync,
  fetchRuneProfile,
  notableItems,
  knownCombatAchievementIds,
  onProgress,
}: {
  temple: TempleGroupData;
  accounts: MatchedAccount[];
  /** The in-game clan export, the source of current rank and join date. Members not in it are skipped. */
  clanMembers: ClanListMember[];
  /** Only used for Tavern Diary roles */
  guildMembers: GuildMember[];
  fetchWikiSync: (rsn: string) => Promise<WikiSyncResponse | null>;
  /**
   * Fallback for members missing from the Temple group collection log or WikiSync.
   * Resolves null when the member has no RuneProfile, and throws on failure.
   */
  fetchRuneProfile: (
    rsn: string,
    options: { includeCombatAchievements: boolean },
  ) => Promise<RuneProfileProfile | null>;
  notableItems: [string, ItemCategory][];
  /** Every combat achievement ID the wiki knows about */
  knownCombatAchievementIds: Set<number>;
  /** Called after each member is resolved, including skipped members */
  onProgress?: (completed: number, total: number) => void;
}): Promise<AutoRankRow[]> {
  assertNotableItemPoints(notableItems);

  const accountsByRsn = groupAccountsByRsn(accounts);
  const clanMembersByRsn = indexClanMembers(clanMembers);
  const guildMembersById = new Map(guildMembers.map((member) => [member.id, member]));
  const guildMembersByNickname = indexGuildMembersByNickname(guildMembers);

  const groupMembers = collectGroupMembers(temple);
  let completed = 0;

  onProgress?.(completed, groupMembers.length);

  return mapWithConcurrency(
    groupMembers,
    wikiSyncConcurrency,
    async ({ key, rsn, memberInfo, collectionLogMember }): Promise<AutoRankRow> => {
      const clanMember = clanMembersByRsn.get(key);
      // Accounts are matched to the in-game name from the clan export, or Temple's when the
      // member isn't in it
      const matches = accountsByRsn.get(accountNameKey(clanMember?.rsn ?? rsn)) ?? [];
      const [account] = matches;
      const currentRank =
        clanMember?.rank ?? (matches.length === 1 ? (account?.rank ?? undefined) : undefined);
      const row: AutoRankRow = { rsn, currentRank };

      // Temple can lag behind the clan, and the clan export is the only source of join dates
      if (!clanMember) {
        return skip(row, "Not in clan");
      }

      if (matches.length > 1) {
        return skip(row, "Ambiguous");
      }

      if (account && !guildMembersById.has(account.discordId)) {
        return skip(
          {
            ...row,
            discordId: account.discordId,
            discordName: account.discordName,
            discordMatchedBy: "Account",
            accountId: account.id,
          },
          "Not in Discord",
        );
      }

      // A linked account is authoritative; otherwise fall back to an exact, unique nickname
      const guildMember = account
        ? guildMembersById.get(account.discordId)
        : (guildMembersByNickname.get(key) ?? undefined);
      const discordUser: Pick<
        AutoRankRow,
        "discordId" | "discordName" | "discordMatchedBy" | "accountId"
      > = account
        ? {
            discordId: account.discordId,
            discordName: account.discordName,
            discordMatchedBy: "Account",
            accountId: account.id,
          }
        : guildMember
          ? {
              discordId: guildMember.id,
              discordName: guildMember.nick ?? undefined,
              discordMatchedBy: "Nickname",
            }
          : {};
      const knownRow: AutoRankRow = { ...row, ...discordUser, currentRank };

      if (account?.draftRankStructure && account.draftRankStructure !== "Standard") {
        return skip(knownRow, "Non-standard structure");
      }

      if (currentRank && !StandardRank.safeParse(currentRank).success) {
        return skip(knownRow, "Staff / non-standard rank");
      }

      const { joinDate } = clanMember;

      try {
        const wikiSyncData = await fetchWikiSync(account?.name ?? clanMember.rsn);

        if (!memberInfo) {
          return skip(knownRow, "Missing Temple stats");
        }

        // RuneProfile stands in for a missing Temple collection log or WikiSync data. It is rate
        // limited, so it's only looked up for members who could otherwise be ranked.
        let runeProfile: RuneProfileProfile | null = null;

        if (!collectionLogMember || !wikiSyncData) {
          try {
            runeProfile = await fetchRuneProfile(account?.name ?? clanMember.rsn, {
              includeCombatAchievements: !wikiSyncData,
            });
          } catch (error) {
            if (error instanceof RuneProfileTimeLimitError) {
              return skip(knownRow, "RuneProfile time limit");
            }

            // A rate limit or outage is not the same as the member having no data
            Sentry.captureException(error, { tags: { rsn } });

            return skip(knownRow, "RuneProfile unavailable");
          }
        }

        const runeProfileAchievements = wikiSyncData ? null : (runeProfile?.achievements ?? null);
        const combatAchievements =
          wikiSyncData?.combat_achievements ?? runeProfileAchievements?.combatAchievements ?? [];
        const unknownCombatAchievementIds = combatAchievements.filter(
          (id) => !knownCombatAchievementIds.has(id),
        );

        // An unknown ID makes the combat achievement tier incalculable, which would otherwise become "None"
        if (unknownCombatAchievementIds.length > 0) {
          throw new Error(
            `Unknown combat achievement IDs: ${unknownCombatAchievementIds.join(", ")}`,
          );
        }

        const verified = await buildVerifiedRankInput({
          memberInfo,
          collectionLogMember,
          runeProfileCollectionLog: collectionLogMember ? null : runeProfile?.collectionLog,
          collectionLogTotal: temple.collectionLog.total_collections_available,
          itemNames: temple.itemNames,
          wikiSyncData,
          runeProfileAchievements,
          joinDate,
          // Discord is optional: without roles, no Tavern Diary bonus is applied
          discordRoles: guildMember?.roles ?? new Set(),
          previouslyEligibleItems: account?.previouslyEligibleItems ?? new Set(),
        });

        if (!verified.success) {
          return skip(knownRow, verified.reason);
        }

        const { rank, totalPoints } = calculatePlayerRank(verified.input, notableItems);

        return {
          ...knownRow,
          calculatedRank: rank,
          totalPoints,
          isRankUp: isRankUp(currentRank, rank),
          hasDiscordRoles: Boolean(guildMember),
          verified: {
            input: verified.input,
            isTempleCollectionLogOutdated: verified.isTempleCollectionLogOutdated,
            collectionLogSource: verified.collectionLogSource,
            achievementDataSource: verified.achievementDataSource,
          },
        };
      } catch (error) {
        Sentry.captureException(error, { tags: { rsn } });

        return skip(knownRow, "Error");
      }
    },
    () => onProgress?.(++completed, groupMembers.length),
  );
}
