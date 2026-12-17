import type { RankSubmissionData } from "@/database/entities/rank-submission.entity";
import type { PlayerDetailsResponse } from "../data-sources/fetch-player-details/fetch-player-details";

/**
 * Replaces draft values the member can't legitimately change with the server's own values,
 * so a tampered draft can't inflate the calculated rank.
 *
 * - The join date comes from the account, the collection log total from Temple,
 *   and the bonus multipliers from the member's Discord roles.
 * - EHP and EHB come from Temple when its player stats are available. Without them the member
 *   enters EHP and EHB by hand, and the application can't be auto-approved.
 */
export function applyServerOwnedFields(
  savedData: RankSubmissionData,
  playerDetails: PlayerDetailsResponse,
): RankSubmissionData {
  return {
    ...savedData,
    joinDate: playerDetails.joinDate,
    collectionLogTotal: playerDetails.collectionLogTotal,
    collectionLogBonusMultiplier: playerDetails.collectionLogBonusMultiplier,
    combatBonusMultiplier: playerDetails.combatBonusMultiplier,
    skillingBonusMultiplier: playerDetails.skillingBonusMultiplier,
    notableItemsBonusMultiplier: playerDetails.notableItemsBonusMultiplier,
    ...(playerDetails.hasTemplePlayerStats && {
      ehp: playerDetails.ehp,
      ehb: playerDetails.ehb,
    }),
  };
}
