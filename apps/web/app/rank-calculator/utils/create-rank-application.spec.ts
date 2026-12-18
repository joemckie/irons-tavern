/**
 * @jest-environment node
 */

import * as Sentry from "@sentry/nextjs";
import { http, HttpResponse } from "msw";
import { ChannelType, Routes } from "discord-api-types/v10";
import type { EntityManager } from "@mikro-orm/core";
import { ActionError } from "@/app/action-error";
import type { OSRSAccount } from "@/database/entities/osrs-account";
import type { RankSubmissionData } from "@/database/entities/rank-submission.entity";
import { clientConstants } from "@/config/constants.client";
import { server } from "@/mocks/server";
import { sendMessageFixture } from "@/mocks/discord";
import { earlyGamePlayer } from "@/mocks/misc/form-data";
import { approveSubmission } from "../view/[submissionId]/utils/approve-submission";
import { calculatePlayerRank } from "./calculators/calculate-player-rank";
import { formatNumber } from "./format-number";
import { normaliseEntityName } from "./normalise-entity-name";
import { createRankApplication, type CreateRankApplicationInput } from "./create-rank-application";

jest.mock("@sentry/nextjs");
jest.mock("../view/[submissionId]/utils/approve-submission");

const baseUrl = clientConstants.discord.baseUrl;
const channelId = "discord-channel-id";
const messageId = sendMessageFixture.id;

const postMessage = jest.fn();
const deleteMessage = jest.fn();

const data = { ...earlyGamePlayer, playerName: "Zezima", proofLink: null } as RankSubmissionData;
const { rank, totalPoints } = calculatePlayerRank(data, []);

let em: { create: jest.Mock; flush: jest.Mock };

function buildInput(
  overrides: Partial<CreateRankApplicationInput> = {},
): CreateRankApplicationInput {
  return {
    em: em as unknown as EntityManager,
    osrsAccount: { name: "Zezima" } as OSRSAccount,
    submitterId: "user-id",
    source: "User",
    data,
    diff: {
      achievementDiaries: null,
      acquiredItems: [],
      combatAchievementTier: null,
      collectionLogCount: null,
      totalLevel: null,
      tzhaarCape: null,
      hasBloodTorva: null,
      hasDizanasQuiver: null,
      hasAchievementDiaryCape: null,
      hasMaxCape: null,
    },
    thirdPartyData: {
      hasTemplePlayerStats: true,
      hasTempleCollectionLog: true,
      hasRuneProfileCollectionLog: false,
      hasWikiSyncData: true,
      hasRuneProfileAchievementData: false,
      isTempleCollectionLogOutdated: false,
    },
    notableItems: [],
    ...overrides,
  };
}

beforeEach(() => {
  em = { create: jest.fn(), flush: jest.fn().mockResolvedValue(undefined) };
  jest.mocked(approveSubmission).mockReset();
  postMessage.mockReset().mockImplementation(() => HttpResponse.json(sendMessageFixture));
  deleteMessage.mockReset().mockImplementation(() => new HttpResponse(null, { status: 204 }));

  server.use(
    http.post(`${baseUrl}${Routes.channelMessages(channelId)}`, postMessage),
    http.post(`${baseUrl}${Routes.threads(channelId, messageId)}`, () =>
      HttpResponse.json({ id: "thread-id", type: ChannelType.PublicThread }),
    ),
    http.put(
      `${baseUrl}${Routes.threadMembers(messageId, "user-id")}`,
      () => new HttpResponse(null, { status: 204 }),
    ),
    http.delete(`${baseUrl}${Routes.channelMessage(channelId, messageId)}`, deleteMessage),
  );
});

it("rejects a mismatched expected rank without contacting Discord", async () => {
  const other = rank === "Pawn" ? "Private" : "Pawn";

  await expect(createRankApplication(buildInput({ expectedRank: other }))).rejects.toThrow(
    ActionError,
  );
  expect(postMessage).not.toHaveBeenCalled();
  expect(Sentry.captureMessage).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ level: "warning" }),
  );
});

it("posts the server-calculated total points in the embed", async () => {
  await createRankApplication(buildInput({ expectedRank: rank }));

  const [{ request }] = postMessage.mock.calls[0] as [{ request: Request }];
  const body = (await request.json()) as {
    embeds: { fields: { name: string; value: string }[] }[];
  };
  const field = body.embeds[0].fields.find(({ name }) => name === "Total points");

  expect(field?.value).toBe(formatNumber(totalPoints));
});

it("auto-approves a fully verified Standard application", async () => {
  const result = await createRankApplication(buildInput());

  expect(approveSubmission).toHaveBeenCalledWith({
    rank,
    submissionId: result.submissionId,
    isAutomatic: true,
  });
  expect(result).toMatchObject({ success: true, rank, totalPoints, autoApproved: true });
});

it("does not auto-approve when the diff has a discrepancy", async () => {
  const input = buildInput();
  const result = await createRankApplication({
    ...input,
    diff: { ...input.diff, acquiredItems: [normaliseEntityName("Quest cape")] },
  });

  expect(approveSubmission).not.toHaveBeenCalled();
  expect(result).toMatchObject({ success: true, autoApproved: false });
});

it("does not auto-approve a non-Standard structure", async () => {
  const result = await createRankApplication(
    buildInput({ data: { ...data, rankStructure: "Legacy" } }),
  );

  expect(approveSubmission).not.toHaveBeenCalled();
  expect(result.autoApproved).toBe(false);
});

it("reports created but not auto-approved when approval throws", async () => {
  jest.mocked(approveSubmission).mockRejectedValue(new Error("boom"));

  const result = await createRankApplication(buildInput());

  expect(result).toMatchObject({ success: true, autoApproved: false });
});

it("deletes the Discord message when the save fails", async () => {
  em.flush.mockRejectedValue(new Error("db down"));

  const result = await createRankApplication(buildInput());

  expect(deleteMessage).toHaveBeenCalled();
  expect(result.success).toBe(false);
  expect(approveSubmission).not.toHaveBeenCalled();
});

async function getPostedEmbed() {
  const [{ request }] = postMessage.mock.calls[0] as [{ request: Request }];
  const body = (await request.json()) as { embeds: { description?: string }[] };

  return body.embeds[0];
}

it("saves the submission source", async () => {
  await createRankApplication(buildInput({ source: "Automatic" }));

  const [, created] = em.create.mock.calls[0] as [unknown, { metadata: { source: string } }];

  expect(created.metadata.source).toBe("Automatic");
});

it("marks automatic applications in the embed", async () => {
  await createRankApplication(buildInput({ source: "Automatic" }));

  expect((await getPostedEmbed()).description).toBe(
    "Submitted automatically on behalf of <@user-id>",
  );
});

it("adds no description to user applications", async () => {
  await createRankApplication(buildInput({ source: "User" }));

  expect((await getPostedEmbed()).description).toBeUndefined();
});

it("deletes the Discord message and rethrows when thread creation fails", async () => {
  server.use(
    http.post(
      `${baseUrl}${Routes.threads(channelId, messageId)}`,
      () => new HttpResponse(null, { status: 500 }),
    ),
  );

  await expect(createRankApplication(buildInput())).rejects.toThrow();
  expect(deleteMessage).toHaveBeenCalled();
  expect(em.create).not.toHaveBeenCalled();
});
