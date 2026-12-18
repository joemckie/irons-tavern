"use server";

import { z } from "zod";
import { initORM } from "@/database/db";
import { DraftRankSubmission } from "@/database/entities/draft-rank-submission.entity";
import { authActionClient } from "@/app/safe-action";
import { Rank } from "@/config/enums";
import { PlayerName } from "@/app/schemas/player";
import { ActionError } from "@/app/action-error";
import { RankSubmission } from "@/database/entities/rank-submission.entity";
import { fetchPlayerDetails } from "../../data-sources/fetch-player-details/fetch-player-details";
import { fetchNotableItems } from "../../data-sources/fetch-notable-items";
import { buildSubmissionDiff } from "../../utils/build-submission-diff";
import { getPreviouslyEligibleItems } from "../../utils/get-previously-eligible-items";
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
          collectionLogTotal,
          hasTemplePlayerStats,
          hasTempleCollectionLog,
          hasRuneProfileCollectionLog,
          hasWikiSyncData,
          hasRuneProfileAchievementData,
          isTempleCollectionLogOutdated,
        },
      } = playerDetails;

      if (savedData.collectionLogTotal < collectionLogTotal) {
        throw new ActionError(
          "The in-game collection log has been updated since your last save. Please refresh the page and try again.",
        );
      }

      const previousSubmissions = await em.find(RankSubmission, { osrsAccount });

      const submissionDiff = buildSubmissionDiff({
        savedData,
        playerDetails: playerDetails.data,
        previouslyEligibleItems: getPreviouslyEligibleItems(previousSubmissions),
      });

      const result = await createRankApplication({
        em,
        osrsAccount,
        submitterId: userId,
        source: "User",
        data: applyServerOwnedFields(savedData, playerDetails.data),
        diff: submissionDiff,
        thirdPartyData: {
          hasTemplePlayerStats,
          hasTempleCollectionLog,
          hasRuneProfileCollectionLog,
          hasWikiSyncData,
          hasRuneProfileAchievementData,
          isTempleCollectionLogOutdated,
        },
        notableItems: await fetchNotableItems(),
        expectedRank: rank,
      });

      return { success: result.success };
    },
  );
