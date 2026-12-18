import type { RankSubmissionData } from "@/database/entities/rank-submission.entity";
import { earlyGamePlayer } from "@/mocks/misc/form-data";
import type { PlayerDetailsResponse } from "../data-sources/fetch-player-details/fetch-player-details";
import { applyServerOwnedFields } from "./apply-server-owned-fields";

const tamperedDraft = {
  ...earlyGamePlayer,
  playerName: "Zezima",
  proofLink: null,
  joinDate: new Date("2010-01-01"),
  collectionLogTotal: 9999,
  ehp: 5000,
  ehb: 5000,
  collectionLogBonusMultiplier: 10,
  combatBonusMultiplier: 10,
  skillingBonusMultiplier: 10,
  notableItemsBonusMultiplier: 10,
} as RankSubmissionData;

function playerDetails(overrides: Partial<PlayerDetailsResponse> = {}): PlayerDetailsResponse {
  return {
    ...tamperedDraft,
    joinDate: new Date("2024-06-01"),
    collectionLogTotal: 1600,
    ehp: 120,
    ehb: 80,
    collectionLogBonusMultiplier: 0.05,
    combatBonusMultiplier: 0,
    skillingBonusMultiplier: 0.1,
    notableItemsBonusMultiplier: 0,
    hasTemplePlayerStats: true,
    hasTempleCollectionLog: true,
    hasRuneProfileCollectionLog: false,
    hasWikiSyncData: true,
    hasRuneProfileAchievementData: false,
    hasThirdPartyData: true,
    isTempleCollectionLogOutdated: false,
    isMobileOnly: false,
    ...overrides,
  };
}

describe("applyServerOwnedFields", () => {
  it("replaces the join date, collection log total and bonus multipliers", () => {
    expect(applyServerOwnedFields(tamperedDraft, playerDetails())).toMatchObject({
      joinDate: new Date("2024-06-01"),
      collectionLogTotal: 1600,
      collectionLogBonusMultiplier: 0.05,
      combatBonusMultiplier: 0,
      skillingBonusMultiplier: 0.1,
      notableItemsBonusMultiplier: 0,
    });
  });

  it("replaces EHP and EHB when Temple player stats are available", () => {
    expect(applyServerOwnedFields(tamperedDraft, playerDetails())).toMatchObject({
      ehp: 120,
      ehb: 80,
    });
  });

  it("keeps the entered EHP and EHB without Temple player stats", () => {
    const result = applyServerOwnedFields(
      tamperedDraft,
      playerDetails({ hasTemplePlayerStats: false, ehp: 0, ehb: 0 }),
    );

    expect(result).toMatchObject({ ehp: 5000, ehb: 5000 });
  });

  it("keeps everything else from the draft", () => {
    const result = applyServerOwnedFields(tamperedDraft, playerDetails());

    expect(result.acquiredItems).toBe(tamperedDraft.acquiredItems);
    expect(result.playerName).toBe("Zezima");
    expect(result.rankStructure).toBe(tamperedDraft.rankStructure);
  });
});
