import { earlyGamePlayer } from "@/mocks/misc/form-data";
import type { PlayerDetailsResponse } from "../data-sources/fetch-player-details/fetch-player-details";
import { buildSubmissionDiff } from "./build-submission-diff";

const questCape = "quest cape";
const musicCape = "music cape";
const barrowsGloves = "barrows gloves";

const playerDetails = {
  acquiredItems: {},
  achievementDiaries: {},
  combatAchievementTier: "None",
  collectionLogCount: 0,
  collectionLogTotal: 1000,
  totalLevel: 0,
  joinDate: new Date(),
  hasTemplePlayerStats: true,
  hasTempleCollectionLog: true,
  hasRuneProfileCollectionLog: false,
  hasWikiSyncData: true,
  hasRuneProfileAchievementData: false,
  isTempleCollectionLogOutdated: false,
  tzhaarCape: "None",
  hasBloodTorva: false,
  hasDizanasQuiver: false,
  hasAchievementDiaryCape: false,
  hasMaxCape: false,
} as unknown as PlayerDetailsResponse;

function buildDiff({
  acquiredItems,
  previouslyEligibleItems = [],
  details = {},
}: {
  acquiredItems: Record<string, boolean>;
  previouslyEligibleItems?: string[];
  details?: Partial<PlayerDetailsResponse>;
}) {
  return buildSubmissionDiff({
    savedData: {
      ...earlyGamePlayer,
      collectionLogTotal: 1000,
      playerName: "Zezima",
      proofLink: null,
      acquiredItems,
    },
    playerDetails: { ...playerDetails, ...details },
    previouslyEligibleItems: new Set(previouslyEligibleItems),
  });
}

it("flags a first-time Quest cape claim WikiSync doesn't support", () => {
  expect(buildDiff({ acquiredItems: { [questCape]: true } }).acquiredItems).toContain(questCape);
});

it("does not flag a previously eligible Quest cape", () => {
  expect(
    buildDiff({ acquiredItems: { [questCape]: true }, previouslyEligibleItems: [questCape] })
      .acquiredItems,
  ).not.toContain(questCape);
});

it("flags a first-time Music cape claim WikiSync doesn't support", () => {
  expect(buildDiff({ acquiredItems: { [musicCape]: true } }).acquiredItems).toContain(musicCape);
});

it("does not flag a previously eligible Music cape", () => {
  expect(
    buildDiff({ acquiredItems: { [musicCape]: true }, previouslyEligibleItems: [musicCape] })
      .acquiredItems,
  ).not.toContain(musicCape);
});

it("does not flag the Music cape without WikiSync data", () => {
  expect(
    buildDiff({
      acquiredItems: { [musicCape]: true },
      details: { hasWikiSyncData: false },
    }).acquiredItems,
  ).not.toContain(musicCape);
});

it("does not flag the Music cape when only RuneProfile achievement data is available", () => {
  expect(
    buildDiff({
      acquiredItems: { [musicCape]: true },
      details: { hasWikiSyncData: false, hasRuneProfileAchievementData: true },
    }).acquiredItems,
  ).not.toContain(musicCape);
});

it("checks quest items against RuneProfile achievement data when WikiSync has none", () => {
  expect(
    buildDiff({
      acquiredItems: { [barrowsGloves]: true },
      details: { hasWikiSyncData: false, hasRuneProfileAchievementData: true },
    }).acquiredItems,
  ).toEqual([barrowsGloves]);
});

it("still flags other quest items for previously eligible members", () => {
  expect(
    buildDiff({
      acquiredItems: { [barrowsGloves]: true, [questCape]: true },
      previouslyEligibleItems: [questCape, musicCape],
    }).acquiredItems,
  ).toEqual([barrowsGloves]);
});
