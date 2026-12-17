/**
 * @jest-environment node
 */

import { initORM } from "@/database/db";
import { mockUUID } from "@/test-utils/mock-uuid";
import * as auth from "@/auth";
import { earlyGamePlayer } from "@/mocks/misc/form-data";
import { publishRankSubmissionAction } from "./actions/publish-rank-submission-action";
import { createRankApplication } from "../utils/create-rank-application";
import { fetchPlayerDetails } from "../data-sources/fetch-player-details/fetch-player-details";
import { fetchNotableItems } from "../data-sources/fetch-notable-items";

jest.mock("next/server", () => ({
  ...jest.requireActual<typeof import("next/server")>("next/server"),
  connection: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("../../../database/db", () => ({
  initORM: jest.fn(),
  withRequestContext: jest.fn((callback: () => unknown): unknown => callback()),
}));
jest.mock("../utils/create-rank-application", () => ({ createRankApplication: jest.fn() }));
jest.mock("../data-sources/fetch-notable-items", () => ({ fetchNotableItems: jest.fn() }));
jest.mock("../data-sources/fetch-player-details/fetch-player-details", () => ({
  fetchPlayerDetails: jest.fn(),
}));

const em = { findOne: jest.fn(), find: jest.fn() };
const draft = {
  osrsAccount: { name: "Zezima" },
  data: { ...earlyGamePlayer, collectionLogTotal: 1000, playerName: "Zezima", proofLink: null },
};
const playerDetails = {
  success: true,
  data: {
    acquiredItems: {},
    achievementDiaries: {},
    combatAchievementTier: "None",
    collectionLogCount: 0,
    collectionLogTotal: 1000,
    totalLevel: 0,
    joinDate: new Date(),
    hasTemplePlayerStats: true,
    hasTempleCollectionLog: true,
    hasWikiSyncData: true,
    isTempleCollectionLogOutdated: false,
    tzhaarCape: "None",
    hasBloodTorva: false,
    hasDizanasQuiver: false,
    hasAchievementDiaryCape: false,
    hasMaxCape: false,
  },
};

beforeEach(() => {
  jest.spyOn(console, "error").mockImplementation(jest.fn());
  jest.spyOn(auth, "auth").mockReturnValue({ user: { id: mockUUID } } as never);

  jest.mocked(initORM).mockResolvedValue({ em } as never);
  em.findOne.mockReset().mockResolvedValue(draft);
  em.find.mockReset().mockResolvedValue([]);
  jest
    .mocked(fetchPlayerDetails)
    .mockReset()
    .mockResolvedValue(playerDetails as never);
  jest.mocked(fetchNotableItems).mockReset().mockResolvedValue([]);
  jest
    .mocked(createRankApplication)
    .mockReset()
    .mockResolvedValue({ success: true } as never);
});

it("passes the requested rank to createRankApplication as expectedRank", async () => {
  const result = await publishRankSubmissionAction("Air", "Zezima", { rank: "Striker" });

  expect(result?.serverError).toBeUndefined();
  expect(result?.data).toEqual({ success: true });
  expect(createRankApplication).toHaveBeenCalledWith(
    expect.objectContaining({ expectedRank: "Striker", submitterId: mockUUID, source: "User" }),
  );
});

it("submits the server's join date, bonus multipliers and Temple EHP/EHB, not the draft's", async () => {
  const joinDate = new Date("2024-06-01");

  jest.mocked(fetchPlayerDetails).mockResolvedValue({
    ...playerDetails,
    data: {
      ...playerDetails.data,
      joinDate,
      ehp: 12,
      ehb: 34,
      collectionLogBonusMultiplier: 0,
      combatBonusMultiplier: 0,
      skillingBonusMultiplier: 0,
      notableItemsBonusMultiplier: 0,
    },
  } as never);
  em.findOne.mockResolvedValue({
    ...draft,
    data: { ...draft.data, ehp: 9999, ehb: 9999, combatBonusMultiplier: 50 },
  });

  await publishRankSubmissionAction("Air", "Zezima", { rank: "Striker" });

  const [[{ data }]] = jest.mocked(createRankApplication).mock.calls;

  expect(data).toMatchObject({ joinDate, ehp: 12, ehb: 34, combatBonusMultiplier: 0 });
});

it("rejects a rank the account already has", async () => {
  const result = await publishRankSubmissionAction("Striker", "Zezima", { rank: "Striker" });

  expect(result?.serverError).toBe("You already have this rank!");
  expect(createRankApplication).not.toHaveBeenCalled();
});

it("rejects when there is no saved draft", async () => {
  em.findOne.mockResolvedValue(null);

  const result = await publishRankSubmissionAction("Air", "Zezima", { rank: "Striker" });

  expect(result?.serverError).toBe("No saved data!");
  expect(createRankApplication).not.toHaveBeenCalled();
});

it("rejects when the in-game collection log total has grown", async () => {
  jest.mocked(fetchPlayerDetails).mockResolvedValue({
    ...playerDetails,
    data: { ...playerDetails.data, collectionLogTotal: 1001 },
  } as never);

  const result = await publishRankSubmissionAction("Air", "Zezima", { rank: "Striker" });

  expect(result?.serverError).toMatch(/in-game collection log has been updated/);
  expect(createRankApplication).not.toHaveBeenCalled();
});
