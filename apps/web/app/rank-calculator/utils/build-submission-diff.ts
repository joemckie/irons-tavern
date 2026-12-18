import { z } from "zod";
import { pickBy } from "lodash";
import type { RankSubmissionData } from "@/database/entities/rank-submission.entity";
import type { AchievementDiaryMap, RankSubmissionDiff } from "@/app/schemas/rank-calculator";
import { CombatAchievementTier, DiaryLocation, DiaryTier } from "@/app/schemas/osrs";
import { itemList } from "@/data/item-list";
import {
  isCollectionLogItem,
  isCombatAchievementItem,
  isQuestItem,
  Item,
} from "@/app/schemas/items";
import type { PlayerDetailsResponse } from "../data-sources/fetch-player-details/fetch-player-details";
import { normaliseEntityName } from "./normalise-entity-name";

const musicCape = normaliseEntityName("Music cape");

export function buildSubmissionDiff({
  savedData,
  playerDetails: {
    acquiredItems,
    achievementDiaries,
    combatAchievementTier,
    collectionLogCount,
    totalLevel,
    hasTemplePlayerStats,
    hasTempleCollectionLog,
    hasRuneProfileCollectionLog,
    hasWikiSyncData,
    hasRuneProfileAchievementData,
    tzhaarCape,
    hasBloodTorva,
    hasDizanasQuiver,
    hasAchievementDiaryCape,
    hasMaxCape,
  },
  previouslyEligibleItems,
}: {
  savedData: RankSubmissionData;
  playerDetails: PlayerDetailsResponse;
  previouslyEligibleItems: Set<string>;
}): RankSubmissionDiff {
  const hasCollectionLog = hasTempleCollectionLog || hasRuneProfileCollectionLog;
  // Quests, diaries and combat achievements. Music is only ever verified through WikiSync.
  const hasAchievementData = hasWikiSyncData || hasRuneProfileAchievementData;

  const itemMap = Object.values(itemList)
    .flatMap(({ items }) => items)
    .reduce<Record<string, Item>>(
      (acc, item) => ({
        ...acc,
        [normaliseEntityName(item.name)]: item,
      }),
      {},
    );

  return {
    achievementDiaries:
      hasAchievementData && savedData.achievementDiaries && achievementDiaries
        ? (
            Object.entries(achievementDiaries) as [DiaryLocation, DiaryTier][]
          ).reduce<AchievementDiaryMap>((acc, [diaryLocation, diaryTier]) => {
            if (
              DiaryTier.options.indexOf(achievementDiaries[diaryLocation] ?? "None") <
              DiaryTier.options.indexOf(savedData.achievementDiaries[diaryLocation] ?? "None")
            ) {
              return { ...acc, [diaryLocation]: diaryTier };
            }

            return acc;
          }, {} as AchievementDiaryMap)
        : null,
    acquiredItems: [
      ...new Set<string>([
        ...(hasWikiSyncData && savedData.acquiredItems[musicCape] && !acquiredItems[musicCape]
          ? [musicCape]
          : []),
        ...(hasAchievementData
          ? z.array(z.string()).parse(
              Object.values(
                pickBy(Object.keys(savedData.acquiredItems), (key) => {
                  if (isQuestItem(itemMap[key]) || isCombatAchievementItem(itemMap[key])) {
                    return !acquiredItems[key];
                  }

                  return false;
                }),
              ),
            )
          : []),
        ...(hasCollectionLog
          ? z.array(z.string()).parse(
              Object.values(
                pickBy(Object.keys(savedData.acquiredItems), (key) => {
                  if (isCollectionLogItem(itemMap[key])) {
                    return !acquiredItems[key];
                  }

                  return false;
                }),
              ),
            )
          : []),
      ]),
    ].filter((key) => !previouslyEligibleItems.has(key)),
    combatAchievementTier:
      hasAchievementData &&
      CombatAchievementTier.options.indexOf(combatAchievementTier) <
        CombatAchievementTier.options.indexOf(savedData.combatAchievementTier)
        ? combatAchievementTier
        : null,
    collectionLogCount:
      hasTemplePlayerStats && collectionLogCount < savedData.collectionLogCount
        ? collectionLogCount
        : null,
    totalLevel: hasTemplePlayerStats && totalLevel < savedData.totalLevel ? totalLevel : null,
    tzhaarCape: hasCollectionLog && tzhaarCape !== savedData.tzhaarCape ? tzhaarCape : null,
    hasBloodTorva:
      hasAchievementData && hasBloodTorva !== savedData.hasBloodTorva ? !!hasBloodTorva : null,
    hasDizanasQuiver:
      hasCollectionLog && hasDizanasQuiver !== savedData.hasDizanasQuiver
        ? !!hasDizanasQuiver
        : null,
    hasAchievementDiaryCape:
      hasAchievementData && hasAchievementDiaryCape !== savedData.hasAchievementDiaryCape
        ? !!hasAchievementDiaryCape
        : null,
    hasMaxCape: hasTemplePlayerStats && hasMaxCape !== savedData.hasMaxCape ? !!hasMaxCape : null,
  };
}
