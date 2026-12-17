/**
 * @jest-environment node
 */

import * as Sentry from "@sentry/nextjs";
import type { ItemCategory } from "@/app/schemas/items";
import { earlyGamePlayer, endGamePlayer, midGamePlayer } from "@/mocks/misc/form-data";
import { calculatePlayerRank } from "../../utils/calculators/calculate-player-rank";
import { summariseApplicationHistory } from "./fetch-application-history";

jest.mock("@sentry/nextjs");
jest.mock("../../utils/calculators/calculate-player-rank", () => {
  const actual = jest.requireActual<typeof import("../../utils/calculators/calculate-player-rank")>(
    "../../utils/calculators/calculate-player-rank",
  );
  return { ...actual, calculatePlayerRank: jest.fn(actual.calculatePlayerRank) };
});

const notableItems: [string, ItemCategory][] = [
  ["Early game", { items: [{ image: "", name: "Tome of fire", points: 50 }] }],
];

type Submission = Parameters<typeof summariseApplicationHistory>[0]["submissions"][number];

function submission(
  data: object,
  status: "Pending" | "Approved" | "Rejected",
  submittedAt: string,
): Submission {
  return {
    data: data as Submission["data"],
    metadata: { status, submittedAt: new Date(submittedAt) } as Submission["metadata"],
  };
}

describe("summariseApplicationHistory", () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date("2026-11-27"));
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it("reports a pending submission", () => {
    const result = summariseApplicationHistory(
      {
        rank: "Striker",
        submissions: [
          submission(earlyGamePlayer, "Approved", "2026-01-01"),
          submission(earlyGamePlayer, "Pending", "2026-02-01"),
        ],
      },
      notableItems,
    );

    expect(result).toMatchObject({ accountRank: "Striker", hasPendingSubmission: true });
  });

  it("reports no pending submission when none are pending", () => {
    const result = summariseApplicationHistory(
      { rank: null, submissions: [submission(earlyGamePlayer, "Rejected", "2026-01-01")] },
      notableItems,
    );

    expect(result).toMatchObject({ accountRank: null, hasPendingSubmission: false });
  });

  it("recalculates the latest Standard submission's rank", () => {
    const older = submission(earlyGamePlayer, "Approved", "2026-01-01");
    const newer = submission(endGamePlayer, "Rejected", "2026-03-01");

    const result = summariseApplicationHistory(
      { rank: null, submissions: [newer, older] },
      notableItems,
    );

    const expected = calculatePlayerRank(endGamePlayer, notableItems).rank;
    expect(result?.latestStandardSubmissionRank).toBe(expected);
    expect(expected).not.toBe(calculatePlayerRank(midGamePlayer, notableItems).rank);
    expect(expected).not.toBe(calculatePlayerRank(earlyGamePlayer, notableItems).rank);
  });

  it("ignores non-Standard submissions for the latest rank", () => {
    const result = summariseApplicationHistory(
      {
        rank: null,
        submissions: [
          submission({ ...earlyGamePlayer, rankStructure: "Legacy" }, "Approved", "2026-01-01"),
        ],
      },
      notableItems,
    );

    expect(result?.latestStandardSubmissionRank).toBeNull();
  });

  it("returns null when the latest submission cannot be recalculated", () => {
    const error = new Error("boom");
    jest.mocked(calculatePlayerRank).mockImplementationOnce(() => {
      throw error;
    });

    const result = summariseApplicationHistory(
      { rank: null, submissions: [submission(earlyGamePlayer, "Approved", "2026-01-01")] },
      notableItems,
    );

    expect(result).toBeNull();
    expect(Sentry.captureException).toHaveBeenCalledWith(error);
  });
});
