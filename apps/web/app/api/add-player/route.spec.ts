/**
 * @jest-environment node
 */

import { NextRequest } from "next/server";
import { ActionError } from "@/app/action-error";
import { withRequestContext } from "@/database/db";
import { persistPlayerAccount } from "@/app/rank-calculator/players/utils/persist-player-account";
import { validatePlayerExists } from "@/app/rank-calculator/players/validation/player-validation";
import { POST } from "./route";

jest.mock("../../rank-calculator/players/utils/persist-player-account", () => ({
  persistPlayerAccount: jest.fn(),
}));
jest.mock("../../rank-calculator/players/validation/player-validation", () => ({
  validatePlayerExists: jest.fn(),
}));
const findOne = jest.fn<Promise<{ name: string } | null>, []>();
jest.mock("../../../database/db", () => ({
  withRequestContext: jest.fn((cb: (em: unknown) => Promise<unknown>) => cb({ findOne })),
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
  findOne.mockResolvedValue(null);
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

it("returns 200 without changes when the user already registered the RSN", async () => {
  findOne.mockResolvedValue({ name: "Zezima" });

  const response = await POST(request({ ...validBody, rsn: "zezima" }));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true, created: false, rsn: "Zezima" });
  expect(findOne).toHaveBeenCalledWith(expect.anything(), { user: "123", name: "zezima" });
  expect(validatePlayerExists).not.toHaveBeenCalled();
  expect(persistPlayerAccount).not.toHaveBeenCalled();
});

it("returns 200 when the account is registered while the request is in flight", async () => {
  findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({ name: "Zezima" });
  jest.mocked(persistPlayerAccount).mockRejectedValue(new ActionError("dupe"));

  const response = await POST(request(validBody));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true, created: false, rsn: "Zezima" });
});

it("returns 500 when persisting reports a duplicate that cannot be found", async () => {
  findOne.mockResolvedValue(null);
  jest.mocked(persistPlayerAccount).mockRejectedValue(new ActionError("dupe"));

  expect((await POST(request(validBody))).status).toBe(500);
});

it("persists the account with defaults and returns 201", async () => {
  const response = await POST(request(validBody));

  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ success: true, created: true, rsn: "Zezima" });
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
      return await cb({ findOne } as never);
    } finally {
      isInContext = false;
    }
  });
  findOne.mockImplementation(() => {
    expect(isInContext).toBe(true);
    return Promise.resolve(null);
  });
  jest.mocked(persistPlayerAccount).mockImplementation(() => {
    expect(isInContext).toBe(true);
    return Promise.resolve({ playerName: "Zezima" });
  });

  expect((await POST(request(validBody))).status).toBe(201);
});
