"use server";

import { z } from "zod";
import { initORM } from "@/database/db";
import { DraftRankSubmission } from "@/database/entities/draft-rank-submission.entity";
import { authActionClient } from "@/app/safe-action";
import { AchievementDiaryMap, RankSubmissionDiff } from "@/app/schemas/rank-calculator";
import { Rank } from "@/config/enums";
import { PlayerName } from "@/app/schemas/player";
import { ActionError } from "@/app/action-error";
import { pickBy } from "lodash";
import { CombatAchievementTier, DiaryLocation, DiaryTier } from "@/app/schemas/osrs";
import { itemList } from "@/data/item-list";
import {
  isCollectionLogItem,
  isCombatAchievementItem,
  isQuestItem,
  Item,
} from "@/app/schemas/items";
import { fetchPlayerDetails } from "../../data-sources/fetch-player-details/fetch-player-details";
import { fetchNotableItems } from "../../data-sources/fetch-notable-items";
import { normaliseEntityName } from "../../utils/normalise-entity-name";
import { createRankApplication } from "../../utils/create-rank-application";
import { applyServerOwnedFields } from "../../utils/apply-server-owned-fields";

export const publishRankSubmissionAction = authActionClient
  .metadata({ actionName: "publish-rank-submission" })
  .bindArgsSchemas<[currentRank: z.ZodOptional<typeof Rank>, playerName: typeof PlayerName]>([
    Rank.optional(),
    PlayerName,
  ])
  .inputSchema(z.object({ rank: Rank }))
  .action(
    async ({
      ctx: { userId },
      bindArgsParsedInputs: [currentRank, playerName],
      parsedInput: { rank },
    }) => {
      if (rank === currentRank) {
        throw new ActionError("You already have this rank!");
      }

      const { em } = await initORM();
      const draft = await em.findOne(DraftRankSubmission, {
        osrsAccount: { user: userId, name: playerName },
      });

      if (!draft) {
        throw new ActionError("No saved data!");
      }

      const { data: savedData, osrsAccount } = draft;

      const playerDetails = await fetchPlayerDetails(em, playerName, userId, false);

      if (!playerDetails.success) {
        throw new Error("Failed to retrieve player details. Please try again later.");
      }

      const {
        data: {
          acquiredItems,
          achievementDiaries,
          combatAchievementTier,
          collectionLogCount,
          collectionLogTotal,
          totalLevel,
          hasTemplePlayerStats,
          hasTempleCollectionLog,
          hasWikiSyncData,
          isTempleCollectionLogOutdated,
          tzhaarCape,
          hasBloodTorva,
          hasDizanasQuiver,
          hasAchievementDiaryCape,
          hasMaxCape,
        },
      } = playerDetails;

      if (savedData.collectionLogTotal < collectionLogTotal) {
        throw new ActionError(
          "The in-game collection log has been updated since your last save. Please refresh the page and try again.",
        );
      }

      const itemMap = Object.values(itemList)
        .flatMap(({ items }) => items)
        .reduce<Record<string, Item>>(
          (acc, item) => ({
            ...acc,
            [normaliseEntityName(item.name)]: item,
          }),
          {},
        );

      const submissionDiff = {
        achievementDiaries:
          hasWikiSyncData && savedData.achievementDiaries && achievementDiaries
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
            ...(hasWikiSyncData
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
            ...(hasTempleCollectionLog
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
        ],
        combatAchievementTier:
          hasWikiSyncData &&
          CombatAchievementTier.options.indexOf(combatAchievementTier) <
            CombatAchievementTier.options.indexOf(savedData.combatAchievementTier)
            ? combatAchievementTier
            : null,
        collectionLogCount:
          hasTemplePlayerStats && collectionLogCount < savedData.collectionLogCount
            ? collectionLogCount
            : null,
        totalLevel: hasTemplePlayerStats && totalLevel < savedData.totalLevel ? totalLevel : null,
        tzhaarCape:
          hasTempleCollectionLog && tzhaarCape !== savedData.tzhaarCape ? tzhaarCape : null,
        hasBloodTorva:
          hasWikiSyncData && hasBloodTorva !== savedData.hasBloodTorva ? !!hasBloodTorva : null,
        hasDizanasQuiver:
          hasTempleCollectionLog && hasDizanasQuiver !== savedData.hasDizanasQuiver
            ? !!hasDizanasQuiver
            : null,
        hasAchievementDiaryCape:
          hasWikiSyncData && hasAchievementDiaryCape !== savedData.hasAchievementDiaryCape
            ? !!hasAchievementDiaryCape
            : null,
        hasMaxCape:
          hasTemplePlayerStats && hasMaxCape !== savedData.hasMaxCape ? !!hasMaxCape : null,
      } satisfies RankSubmissionDiff;

      const result = await createRankApplication({
        em,
        osrsAccount,
        submitterId: userId,
        data: applyServerOwnedFields(savedData, playerDetails.data),
        diff: submissionDiff,
        thirdPartyData: {
          hasTemplePlayerStats,
          hasTempleCollectionLog,
          hasWikiSyncData,
          isTempleCollectionLogOutdated,
        },
        notableItems: await fetchNotableItems(),
        expectedRank: rank,
      });

      return { success: result.success };
    },
  );
