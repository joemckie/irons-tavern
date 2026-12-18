/**
 * @jest-environment node
 */

import type { UUID } from "node:crypto";
import * as Sentry from "@sentry/nextjs";
import { NextRequest } from "next/server";
import { serverConstants } from "@/config/constants.server";
import { withJobLock } from "@/database/with-job-lock";
import { buildAutoRankReport } from "@/app/rank-calculator/auto-ranks/build-auto-rank-report";
import { fetchApplicationHistory } from "@/app/rank-calculator/auto-ranks/data-sources/fetch-application-history";
import { createRankApplication } from "@/app/rank-calculator/utils/create-rank-application";
import type { AutoRankRow } from "@/app/rank-calculator/auto-ranks/auto-rank-row";
import { GET } from "./route";

jest.mock("../../../database/db", () => ({
  withRequestContext: jest.fn((cb: (em: unknown) => Promise<unknown>) =>
    cb({ findOneOrFail: jest.fn().mockResolvedValue({ name: "Account Name" }) }),
  ),
}));
jest.mock("../../../database/with-job-lock", () => ({ withJobLock: jest.fn() }));
jest.mock("../../rank-calculator/auto-ranks/build-auto-rank-report", () => ({
  buildAutoRankReport: jest.fn(),
}));
jest.mock("../../rank-calculator/auto-ranks/data-sources/fetch-application-history", () => ({
  fetchApplicationHistory: jest.fn(),
}));
jest.mock("../../rank-calculator/utils/create-rank-application", () => ({
  createRankApplication: jest.fn(),
}));

jest.mock("@sentry/nextjs");

const captureMessage = jest.mocked(Sentry.captureMessage);
const captureException = jest.mocked(Sentry.captureException);
const withMonitor = jest.mocked(Sentry.withMonitor);

function row(rsn: string): AutoRankRow {
  return {
    rsn,
    discordId: `discord-${rsn}`,
    accountId: `account-${rsn}`,
    discordMatchedBy: "Account",
    currentRank: "Steel",
    calculatedRank: "Rune",
    isRankUp: true,
    verified: {
      input: { totalLevel: 2000 } as never,
      isTempleCollectionLogOutdated: false,
      collectionLogSource: "TempleOSRS",
      achievementDataSource: "WikiSync",
    },
  };
}

function request(query = "", token: string | null = "test-cron-secret") {
  return new NextRequest(`https://localhost/api/submit-auto-ranks${query}`, {
    headers: token === null ? {} : { authorization: `Bearer ${token}` },
  });
}

afterEach(() => {
  jest.restoreAllMocks();
});

beforeEach(() => {
  jest.clearAllMocks();
  withMonitor.mockImplementation((_name, callback) => callback());
  jest
    .mocked(buildAutoRankReport)
    .mockResolvedValue({ rows: [row("a"), row("b")], notableItems: [] });
  jest.mocked(fetchApplicationHistory).mockResolvedValue(
    new Map([
      [
        "account-a",
        { accountRank: "Steel", hasPendingSubmission: false, latestStandardSubmissionRank: null },
      ],
      [
        "account-b",
        { accountRank: "Steel", hasPendingSubmission: false, latestStandardSubmissionRank: null },
      ],
    ]),
  );
  jest.mocked(createRankApplication).mockResolvedValue({
    success: true,
    submissionId: "s" as UUID,
    rank: "Rune",
    totalPoints: 1,
    autoApproved: true,
  });
  jest
    .mocked(withJobLock)
    .mockImplementation(async (_name, _ttl, fn) => ({ acquired: true, result: await fn() }));
});

it("returns 401 without the bearer token", async () => {
  const response = await GET(request("", null));
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ success: false });
});

it("returns 401 with the wrong token", async () => {
  expect((await GET(request("", "nope"))).status).toBe(401);
});

it("returns 401 when CRON_SECRET is not configured", async () => {
  jest.replaceProperty(serverConstants, "cronSecret", undefined);
  expect((await GET(request("", "undefined"))).status).toBe(401);
});

it("returns 409 when another run holds the lock", async () => {
  jest.mocked(withJobLock).mockResolvedValue({ acquired: false });
  const response = await GET(request());
  expect(response.status).toBe(409);
  expect(buildAutoRankReport).not.toHaveBeenCalled();
  expect(await response.json()).toEqual({ success: false, reason: "Already running" });
});

it("returns the would-be applications on a dry run without writing", async () => {
  const response = await GET(request("?dry_run=true"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    success: true,
    dryRun: true,
    wouldCreate: [
      { rsn: "a", rank: "Rune" },
      { rsn: "b", rank: "Rune" },
    ],
    skipped: [],
  });
  expect(createRankApplication).not.toHaveBeenCalled();
  expect(withJobLock).not.toHaveBeenCalled();
  expect(withMonitor).not.toHaveBeenCalled();
});

it("creates nothing and alerts when the limit is exceeded", async () => {
  const response = await GET(request("?max=1"));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    success: false,
    reason: "Limit exceeded",
    eligible: [
      { rsn: "a", rank: "Rune" },
      { rsn: "b", rank: "Rune" },
    ],
    skipped: [],
  });
  expect(captureMessage).toHaveBeenCalledWith(
    "submit-auto-ranks: 2 eligible members exceeds the limit of 1",
    "error",
  );
  expect(createRankApplication).not.toHaveBeenCalled();
});

it("does not alert when a dry run exceeds the limit", async () => {
  const response = await GET(request("?max=1&dry_run=true"));
  expect(await response.json()).toMatchObject({ success: false, reason: "Limit exceeded" });
  expect(captureMessage).not.toHaveBeenCalled();
});

it("reports a failed save as failed", async () => {
  jest.mocked(createRankApplication).mockResolvedValueOnce({
    success: false,
    submissionId: "s" as UUID,
    rank: "Rune",
    totalPoints: 1,
    autoApproved: false,
  });
  const body = (await (await GET(request())).json()) as { failed: unknown; created: unknown[] };
  expect(body.failed).toEqual([{ rsn: "a", error: "Save failed" }]);
  expect(body.created).toHaveLength(1);
  expect(captureMessage).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ tags: { rsn: "a" } }),
  );
});

it("creates applications and reports each outcome", async () => {
  const response = await GET(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    success: true,
    created: [
      { rsn: "a", rank: "Rune", autoApproved: true },
      { rsn: "b", rank: "Rune", autoApproved: true },
    ],
    skipped: [],
    failed: [],
  });
  expect(withMonitor).toHaveBeenCalledWith("submit-auto-ranks", expect.any(Function), {
    schedule: { type: "crontab", value: "0 6 * * *" },
    maxRuntime: 6,
  });
  expect(withJobLock).toHaveBeenCalledWith("submit-auto-ranks", 360, expect.any(Function));
  expect(createRankApplication).toHaveBeenCalledWith(
    expect.objectContaining({
      source: "Automatic",
      expectedRank: "Rune",
      submitterId: "discord-a",
      data: { totalLevel: 2000, playerName: "Account Name", proofLink: null },
      thirdPartyData: {
        hasTemplePlayerStats: true,
        hasTempleCollectionLog: true,
        hasRuneProfileCollectionLog: false,
        hasWikiSyncData: true,
        hasRuneProfileAchievementData: false,
        isTempleCollectionLogOutdated: false,
      },
    }),
  );
});

it("continues after a member fails", async () => {
  jest.mocked(createRankApplication).mockRejectedValueOnce(new Error("boom"));
  const response = await GET(request());
  const body = (await response.json()) as { failed: unknown; created: unknown[] };
  expect(response.status).toBe(200);
  expect(body.failed).toEqual([{ rsn: "a", error: "boom" }]);
  expect(body.created).toHaveLength(1);
  expect(captureException).toHaveBeenCalledWith(expect.any(Error), { tags: { rsn: "a" } });
});

it("returns 500 and creates nothing when the report fails", async () => {
  jest.mocked(buildAutoRankReport).mockRejectedValue(new Error("temple down"));
  const response = await GET(request());
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ success: false });
  expect(captureException).toHaveBeenCalled();
  expect(createRankApplication).not.toHaveBeenCalled();
});

it("returns 400 for an invalid max", async () => {
  expect((await GET(request("?max=0"))).status).toBe(400);
  expect((await GET(request("?max=abc"))).status).toBe(400);
});
