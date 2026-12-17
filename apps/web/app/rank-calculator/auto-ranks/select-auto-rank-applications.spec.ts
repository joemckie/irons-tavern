import type { PlayerRankInput } from "../utils/calculators/calculate-player-rank";
import type { AutoRankRow } from "./auto-rank-row";
import {
  type ApplicationHistory,
  type ApplicationSkipReason,
  selectAutoRankApplications,
} from "./select-auto-rank-applications";

const verified = {
  input: {} as PlayerRankInput,
  isTempleCollectionLogOutdated: false,
};

function row(overrides: Partial<AutoRankRow> = {}): AutoRankRow {
  return {
    rsn: "Player",
    discordId: "discord-1",
    discordMatchedBy: "Account",
    accountId: "account-1",
    currentRank: "Helper",
    calculatedRank: "Expert",
    isRankUp: true,
    verified,
    ...overrides,
  };
}

function history(overrides: Partial<ApplicationHistory> = {}): ApplicationHistory {
  return {
    accountRank: null,
    hasPendingSubmission: false,
    latestStandardSubmissionRank: null,
    ...overrides,
  };
}

function select(
  rows: AutoRankRow[],
  entry: ApplicationHistory | null = history(),
  limit = 25,
  accountId = "account-1",
) {
  return selectAutoRankApplications(rows, new Map([[accountId, entry]]), limit);
}

describe("selectAutoRankApplications", () => {
  it("selects a linked rank-up with no history", () => {
    const result = select([row()]);

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.accountId).toBe("account-1");
    expect(result.skipped).toEqual([]);
    expect(result.limitExceeded).toBe(false);
  });

  it("ignores rows that are not rank-ups or have no verified input", () => {
    const result = select([
      row({ isRankUp: false }),
      row({ verified: undefined }),
      row({ calculatedRank: undefined }),
    ]);

    expect(result.candidates).toEqual([]);
    expect(result.skipped).toEqual([]);
  });

  it.each<[ApplicationSkipReason, Partial<AutoRankRow>, ApplicationHistory | null]>([
    ["Not linked", { discordMatchedBy: "Nickname" }, history()],
    ["History unavailable", {}, null],
    ["Pending application", {}, history({ hasPendingSubmission: true })],
    ["Already applied", {}, history({ latestStandardSubmissionRank: "Expert" })],
    [
      "Rank already held",
      { currentRank: "Expert", calculatedRank: "Knight" },
      history({ accountRank: "Knight" }),
    ],
    ["Rank already held", {}, history({ accountRank: "Administrator" })],
    ["Rank already held", { currentRank: "Knight", calculatedRank: "Expert" }, history()],
    [
      "Rank already held",
      { currentRank: "Helper", calculatedRank: "Expert" },
      history({ accountRank: "Knight" }),
    ],
    ["Not linked", { discordId: undefined }, history()],
  ])("skips with %s", (reason, rowOverrides, entry) => {
    const result = select([row(rowOverrides)], entry);

    expect(result.candidates).toEqual([]);
    expect(result.skipped).toEqual([{ rsn: "Player", reason }]);
  });

  it("selects when the latest submission was for a lower rank", () => {
    const result = select([row()], history({ latestStandardSubmissionRank: "Striker" }));

    expect(result.candidates).toHaveLength(1);
  });

  it("flags the limit only when candidates exceed it", () => {
    const build = (count: number) => {
      const rows = Array.from({ length: count }, (_, i) =>
        row({ rsn: `P${i}`, accountId: `a${i}` }),
      );
      const map = new Map(rows.map((r) => [r.accountId!, history()]));
      return selectAutoRankApplications(rows, map, 25);
    };

    expect(build(25).limitExceeded).toBe(false);
    expect(build(26).limitExceeded).toBe(true);
  });
});
