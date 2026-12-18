import "core-js/actual/set/intersection";
import "core-js/actual/set/union";
import { itemList } from "@/data/item-list";
import { CollectionLogAcquiredItemMap, WikiSyncResponse } from "@/app/schemas/wiki";
import { GroupCollectionLogMember, MemberInfo } from "@/app/schemas/temple-api";
import { maximumTotalLevel } from "@/app/schemas/osrs";
import { AchievementDiaryMap } from "@/app/schemas/rank-calculator";
import type { RuneProfileCollectionLog } from "../data-sources/fetch-player-details/fetch-runeprofile-profile";
import {
  type PlayerProgress,
  playerProgressFromWikiSync,
} from "../data-sources/fetch-player-details/player-progress";
import { normaliseEntityName } from "../utils/normalise-entity-name";
import { PlayerRankInput } from "../utils/calculators/calculate-player-rank";
import { calculateTavernDiaryTierMultipliers } from "../utils/calculators/calculate-tavern-diary-tier-multipliers";
import { deriveVerifiedAchievements } from "../data-sources/fetch-player-details/utils/derive-verified-achievements";

export type VerifiedRankInputResult =
  | {
      success: true;
      input: PlayerRankInput;
      isTempleCollectionLogOutdated: boolean;
      collectionLogSource: CollectionLogSource;
      achievementDataSource: AchievementDataSource;
    }
  | {
      success: false;
      reason: "Missing Temple stats" | "Missing collection log" | "Missing WikiSync";
    };

export type CollectionLogSource = "TempleOSRS" | "RuneProfile";

export type AchievementDataSource = "WikiSync" | "RuneProfile";

interface VerifiedRankInputSources {
  /** From the group member info, keyed by Temple RSN */
  memberInfo: MemberInfo;
  /** The member's entry in the group collection log */
  collectionLogMember?: GroupCollectionLogMember;
  /** Only used when the member has no entry in the Temple group collection log */
  runeProfileCollectionLog?: RuneProfileCollectionLog | null;
  collectionLogTotal: number;
  /** Item ID → collection log item name */
  itemNames: Record<string, string>;
  wikiSyncData?: WikiSyncResponse | null;
  /** Quests, diaries and combat achievements, only used when the member has no WikiSync data */
  runeProfileAchievements?: PlayerProgress | null;
  /** From `OSRSAccount.joinDate` */
  joinDate: Date;
  discordRoles: Set<string>;
  /** Permanently eligible items from approved submissions, which WikiSync may no longer show */
  previouslyEligibleItems: Set<string>;
}

const emptyAchievementDiaries = {
  "Kourend & Kebos": "None",
  "Lumbridge & Draynor": "None",
  "Western Provinces": "None",
  Ardougne: "None",
  Desert: "None",
  Falador: "None",
  Fremennik: "None",
  Kandarin: "None",
  Karamja: "None",
  Morytania: "None",
  Varrock: "None",
  Wilderness: "None",
} satisfies AchievementDiaryMap;

/**
 * Group member info keys that have a `player_stats.php` equivalent (see `TempleOSRSPlayerStats`).
 * Anything else (F2P, level 3, 1 defence) can't be verified the same way as a manual submission,
 * where `player_stats.php` fails to parse and the member is treated as having no Temple stats.
 */
const verifiableEhpKeys = new Set(["Ehp", "Ehp_im", "Uim_ehp"]);
const verifiableEhbKeys = new Set(["Ehb", "Ehb_im", "Ehb_uim"]);

function buildCollectionLogItems(
  items: GroupCollectionLogMember["items"],
  itemNames: Record<string, string>,
) {
  return Object.entries(items).reduce<CollectionLogAcquiredItemMap>((acc, [id, count]) => {
    const name = itemNames[id];

    if (!name) {
      return acc;
    }

    const key = normaliseEntityName(name);

    // Several item IDs can share a collection log name (e.g. graceful recolours)
    acc[key] = Math.max(acc[key] ?? 0, count);

    return acc;
  }, {});
}

function buildRuneProfileCollectionLogItems({ items }: RuneProfileCollectionLog) {
  return items.reduce<CollectionLogAcquiredItemMap>((acc, { name, count }) => {
    acc[normaliseEntityName(name)] = count;

    return acc;
  }, {});
}

/**
 * Builds the rank calculator input purely from verified third-party data.
 * No draft or saved submission data is used.
 */
export async function buildVerifiedRankInput({
  memberInfo: { skills, bosses, primary_ehp: primaryEhp, primary_ehb: primaryEhb },
  collectionLogMember,
  runeProfileCollectionLog,
  collectionLogTotal,
  itemNames,
  wikiSyncData,
  runeProfileAchievements,
  joinDate,
  discordRoles,
  previouslyEligibleItems,
}: VerifiedRankInputSources): Promise<VerifiedRankInputResult> {
  const collectionLog = collectionLogMember
    ? {
        source: "TempleOSRS" as const,
        count: collectionLogMember.total_collections_finished,
        items: buildCollectionLogItems(collectionLogMember.items, itemNames),
      }
    : runeProfileCollectionLog
      ? {
          source: "RuneProfile" as const,
          count: runeProfileCollectionLog.total_collections_finished,
          items: buildRuneProfileCollectionLogItems(runeProfileCollectionLog),
        }
      : null;

  if (!collectionLog) {
    return { success: false, reason: "Missing collection log" };
  }

  const achievements = wikiSyncData
    ? { source: "WikiSync" as const, progress: playerProgressFromWikiSync(wikiSyncData) }
    : runeProfileAchievements
      ? { source: "RuneProfile" as const, progress: runeProfileAchievements }
      : null;

  if (!achievements) {
    return { success: false, reason: "Missing WikiSync" };
  }

  const totalLevel = skills?.Overall_level;
  const ehp = primaryEhp && verifiableEhpKeys.has(primaryEhp) ? skills?.[primaryEhp] : undefined;
  const ehb = primaryEhb && verifiableEhbKeys.has(primaryEhb) ? bosses?.[primaryEhb] : undefined;

  if (totalLevel === undefined || ehp === undefined || ehb === undefined || !bosses) {
    return { success: false, reason: "Missing Temple stats" };
  }

  const {
    acquiredItems,
    hasMusicCape,
    achievementDiaries,
    combatAchievementTier,
    tzhaarCape,
    hasBloodTorva,
    hasDizanasQuiver,
    hasAchievementDiaryCape,
  } = await deriveVerifiedAchievements({
    playerProgress: achievements.progress,
    collectionLogItems: collectionLog.items,
    zukKillCount: bosses["TzKal-Zuk"] ?? null,
  });

  const allCurrentNotableItemNames = new Set(
    Object.values(itemList)
      .flatMap(({ items }) => items)
      .map(({ name }) => normaliseEntityName(name)),
  );

  // Mirrors fetchPlayerDetails, merging in only permanently eligible items from approved submissions
  const acquiredItemsMap = [
    ...new Set(acquiredItems)
      .union(previouslyEligibleItems)
      .intersection(allCurrentNotableItemNames),
  ].reduce<Record<string, boolean>>(
    (acc, val) => ({
      ...acc,
      [normaliseEntityName(val)]: true,
    }),
    { ...(hasMusicCape && { [normaliseEntityName("Music cape")]: true }) },
  );

  const { collectionLogBonusMultiplier, combatBonusMultiplier, skillingBonusMultiplier } =
    calculateTavernDiaryTierMultipliers(discordRoles);

  return {
    success: true,
    isTempleCollectionLogOutdated: collectionLog.count < (bosses.Collections ?? 0),
    collectionLogSource: collectionLog.source,
    achievementDataSource: achievements.source,
    input: {
      joinDate,
      collectionLogTotal,
      collectionLogCount: Math.max(collectionLog.count, bosses.Collections ?? 0),
      acquiredItems: acquiredItemsMap,
      achievementDiaries: achievementDiaries ?? emptyAchievementDiaries,
      combatAchievementTier: combatAchievementTier ?? "None",
      ehp: Math.round(ehp),
      ehb: Math.round(ehb),
      totalLevel,
      rankStructure: "Standard",
      tzhaarCape,
      hasBloodTorva,
      hasDizanasQuiver,
      hasAchievementDiaryCape,
      hasMaxCape: totalLevel === maximumTotalLevel,
      collectionLogBonusMultiplier,
      combatBonusMultiplier,
      skillingBonusMultiplier,
      notableItemsBonusMultiplier: 0,
    },
  };
}
