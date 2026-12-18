import "server-only";
import { randomUUID, type UUID } from "crypto";
import type { EntityManager } from "@mikro-orm/core";
import * as Sentry from "@sentry/nextjs";
import { format } from "date-fns";
import { ChannelType, Routes } from "discord-api-types/v10";
import { isEmpty, pickBy } from "lodash";
import { ActionError } from "@/app/action-error";
import type { ItemCategory } from "@/app/schemas/items";
import type {
  RankSubmissionDiff,
  RankSubmissionMetadata,
  RankSubmissionSource,
} from "@/app/schemas/rank-calculator";
import { clientConstants } from "@/config/constants.client";
import { serverConstants } from "@/config/constants.server";
import type { Rank } from "@/config/enums";
import type { OSRSAccount } from "@/database/entities/osrs-account";
import {
  RankSubmission,
  type RankSubmissionData,
} from "@/database/entities/rank-submission.entity";
import { discordBotClient } from "@/discord";
import { approveSubmission } from "../view/[submissionId]/utils/approve-submission";
import { calculatePlayerRank } from "./calculators/calculate-player-rank";
import { calculateScaling } from "./calculators/calculate-scaling";
import { formatNumber } from "./format-number";
import { formatPercentage } from "./format-percentage";
import { getRankImageUrl } from "./get-rank-image-url";
import { getRankName } from "./get-rank-name";
import { sendDiscordMessage } from "./send-discord-message";

interface ThirdPartyDataFlags {
  hasTemplePlayerStats: boolean;
  hasTempleCollectionLog: boolean;
  hasRuneProfileCollectionLog: boolean;
  hasWikiSyncData: boolean;
  hasRuneProfileAchievementData: boolean;
  isTempleCollectionLogOutdated: boolean;
}

export interface CreateRankApplicationInput {
  em: EntityManager;
  osrsAccount: OSRSAccount;
  /** Discord ID, saved as `metadata.submittedBy` */
  submitterId: string;
  /** Whether the user applied themselves or the background job applied for them */
  source: RankSubmissionSource;
  data: RankSubmissionData;
  diff: RankSubmissionDiff;
  thirdPartyData: ThirdPartyDataFlags;
  notableItems: [string, ItemCategory][];
  /** When given and different from the calculated rank, the application is rejected */
  expectedRank?: Rank;
}

export interface CreateRankApplicationResult {
  /** False when the database save failed and the Discord message was deleted */
  success: boolean;
  submissionId: UUID;
  rank: Rank;
  totalPoints: number;
  autoApproved: boolean;
}

/** Best effort: a failed delete is reported rather than thrown */
async function deleteDiscordMessage(channelId: string, messageId: string) {
  try {
    await discordBotClient.delete(Routes.channelMessage(channelId, messageId));
  } catch (error) {
    Sentry.captureException(error);
  }
}

export async function createRankApplication({
  em,
  osrsAccount,
  submitterId,
  source,
  data,
  diff,
  thirdPartyData,
  notableItems,
  expectedRank,
}: CreateRankApplicationInput): Promise<CreateRankApplicationResult> {
  const {
    hasTemplePlayerStats,
    hasTempleCollectionLog,
    hasRuneProfileCollectionLog,
    hasWikiSyncData,
    hasRuneProfileAchievementData,
    isTempleCollectionLogOutdated,
  } = thirdPartyData;
  const { rank, totalPoints } = calculatePlayerRank(data, notableItems);

  if (expectedRank && expectedRank !== rank) {
    Sentry.captureMessage("Rank application rank mismatch", {
      level: "warning",
      extra: { expectedRank, calculatedRank: rank, playerName: osrsAccount.name },
    });

    throw new ActionError(
      "Your rank has changed since this page was loaded. Please refresh the page and try again.",
    );
  }

  const { channelId } = serverConstants.discord;
  const submissionId = randomUUID();
  const playerName = osrsAccount.name;
  const { id: discordMessageId } = await sendDiscordMessage(
    {
      embeds: [
        {
          title: `${playerName} rank application`,
          description:
            source === "Automatic"
              ? `Submitted automatically on behalf of <@${submitterId}>`
              : undefined,
          thumbnail: { url: getRankImageUrl(rank, true) },
          fields: [
            { name: "Rank", value: getRankName(rank), inline: true },
            { name: "Rank structure", value: data.rankStructure, inline: true },
            { name: "Total points", value: formatNumber(totalPoints), inline: true },
            { name: "Join date", value: format(data.joinDate, "dd MMM yyyy"), inline: true },
            {
              name: "Scaling",
              value: formatPercentage(calculateScaling(data.joinDate)),
              inline: true,
            },
            { name: "User", value: `<@${submitterId}>`, inline: true },
            {
              name: "View link",
              value: `[Click to view submission](${clientConstants.publicUrl}/rank-calculator/view/${submissionId})`,
            },
          ],
        },
      ],
    },
    channelId,
  );

  const isAutoApprovalAvailable =
    data.rankStructure === "Standard" &&
    (hasTempleCollectionLog || hasRuneProfileCollectionLog) &&
    (hasWikiSyncData || hasRuneProfileAchievementData) &&
    hasTemplePlayerStats &&
    isEmpty(pickBy(diff, (val) => !isEmpty(val)));

  try {
    await discordBotClient.post(Routes.threads(channelId, discordMessageId), {
      body: {
        name: `${playerName} - ${getRankName(rank)}`,
        type: ChannelType.PublicThread,
      },
    });

    try {
      await discordBotClient.put(Routes.threadMembers(discordMessageId, submitterId));
    } catch (error) {
      try {
        // If the user can't be added to the thread, send a comment that mentions them instead
        await sendDiscordMessage({ content: `<@${submitterId}>` }, discordMessageId);
      } catch {
        // Adding the user to the thread is not critical to the process,
        // so if both attempts fail, just capture the exception and continue.
        Sentry.captureException(error);
      }
    }

    em.create(RankSubmission, {
      id: submissionId,
      osrsAccount,
      data,
      metadata: {
        discordMessageId,
        status: "Pending",
        submittedBy: submitterId,
        submittedAt: new Date(),
        actionedBy: null,
        hasTemplePlayerStats,
        hasTempleCollectionLog,
        hasRuneProfileCollectionLog,
        hasWikiSyncData,
        hasRuneProfileAchievementData,
        isTempleCollectionLogOutdated,
        automaticApproval: null,
        source,
      } satisfies RankSubmissionMetadata,
      diff,
    });

    try {
      await em.flush();
    } catch (error) {
      Sentry.captureException(error);
      await deleteDiscordMessage(channelId, discordMessageId);

      return { success: false, submissionId, rank, totalPoints, autoApproved: false };
    }
  } catch (error) {
    // Don't leave an orphaned post that the daily job would duplicate
    await deleteDiscordMessage(channelId, discordMessageId);
    throw error;
  }

  let autoApproved = false;

  if (isAutoApprovalAvailable) {
    try {
      await approveSubmission({ rank, submissionId, isAutomatic: true });
      autoApproved = true;
    } catch (error) {
      // If auto-approval fails, it can still be manually approved later,
      // so we just log the error and continue.
      Sentry.captureException(error);
    }
  }

  return { success: true, submissionId, rank, totalPoints, autoApproved };
}
