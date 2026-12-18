/**
 * @jest-environment node
 */

import { NextRequest } from "next/server";
import { ActionError } from "@/app/action-error";
import { withRequestContext } from "@/database/db";
import { persistPlayerAccount } from "@/app/rank-calculator/players/utils/persist-player-account";
import { assertUniquePlayerRecord } from "@/app/rank-calculator/players/validation/assert-unique-player-record";
import { validatePlayerExists } from "@/app/rank-calculator/players/validation/player-validation";
import { POST } from "./route";

jest.mock("../../rank-calculator/players/utils/persist-player-account", () => ({
  persistPlayerAccount: jest.fn(),
}));
jest.mock("../../rank-calculator/players/validation/assert-unique-player-record", () => ({
  assertUniquePlayerRecord: jest.fn(),
}));
jest.mock("../../rank-calculator/players/validation/player-validation", () => ({
  validatePlayerExists: jest.fn(),
}));
jest.mock("../../../database/db", () => ({
  withRequestContext: jest.fn((cb: () => Promise<unknown>) => cb()),
}));
jest.mock("@sentry/nextjs");

const validBody = { rsn: "Zezima", discordId: "123", userName: "joe" };

function request(body: unknown, token: string | null = "test-bot-secret") {
  return new NextRequest("https://localhost/api/add-player", {
    method: "POST",
    headers: token === null ? {} : { authorization: `Bearer ${token}` },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

afterEach(() => {
  jest.restoreAllMocks();
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(validatePlayerExists).mockResolvedValue(true);
  jest.mocked(assertUniquePlayerRecord).mockResolvedValue(true);
  jest.mocked(persistPlayerAccount).mockResolvedValue({ playerName: "Zezima" });
});

it("returns 401 without the bearer token", async () => {
  expect((await POST(request(validBody, null))).status).toBe(401);
  expect(persistPlayerAccount).not.toHaveBeenCalled();
});

it("returns 400 for malformed JSON", async () => {
  expect((await POST(request("{nope"))).status).toBe(400);
});

it("returns 400 when required fields are missing or the RSN is too long", async () => {
  expect((await POST(request({ rsn: "Zezima" }))).status).toBe(400);
  expect((await POST(request({ ...validBody, rsn: "ThisNameIsTooLong" }))).status).toBe(400);
});

it("returns 422 when the player does not exist", async () => {
  jest.mocked(validatePlayerExists).mockResolvedValue(false);
  expect((await POST(request(validBody))).status).toBe(422);
  expect(persistPlayerAccount).not.toHaveBeenCalled();
});

it("returns 409 when the user already registered the account", async () => {
  jest.mocked(assertUniquePlayerRecord).mockResolvedValue(false);
  expect((await POST(request(validBody))).status).toBe(409);
  expect(persistPlayerAccount).not.toHaveBeenCalled();
});

it("returns 409 when persisting hits a duplicate", async () => {
  jest.mocked(persistPlayerAccount).mockRejectedValue(new ActionError("dupe"));
  expect((await POST(request(validBody))).status).toBe(409);
});

it("persists the account with defaults and returns 201", async () => {
  const response = await POST(request(validBody));

  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ success: true, rsn: "Zezima" });
  expect(persistPlayerAccount).toHaveBeenCalledWith({
    userId: "123",
    userName: "joe",
    playerName: "Zezima",
    joinDate: expect.any(Date) as Date,
    isMobileOnly: false,
  });
});

it("passes through joinDate and isMobileOnly", async () => {
  await POST(request({ ...validBody, joinDate: "2024-01-02T00:00:00.000Z", isMobileOnly: true }));

  expect(persistPlayerAccount).toHaveBeenCalledWith(
    expect.objectContaining({ joinDate: new Date("2024-01-02T00:00:00.000Z"), isMobileOnly: true }),
  );
});

it("checks and persists the account inside a request context", async () => {
  let isInContext = false;
  jest.mocked(withRequestContext).mockImplementationOnce(async (cb) => {
    isInContext = true;
    try {
      return await cb(undefined as never);
    } finally {
      isInContext = false;
    }
  });
  jest.mocked(assertUniquePlayerRecord).mockImplementation(() => Promise.resolve(isInContext));
  jest.mocked(persistPlayerAccount).mockImplementation(() => {
    expect(isInContext).toBe(true);
    return Promise.resolve({ playerName: "Zezima" });
  });

  expect((await POST(request(validBody))).status).toBe(201);
});
