/**
 * @jest-environment node
 */

import * as Sentry from "@sentry/nextjs";
import { auth } from "@/auth";
import { buildAutoRankReport } from "@/app/rank-calculator/auto-ranks/build-auto-rank-report";
import type { AutoRankStreamEvent } from "@/app/rank-calculator/auto-ranks/auto-rank-stream";
import { GET } from "./route";

jest.mock("../../../auth", () => ({ auth: jest.fn() }));
jest.mock("../../rank-calculator/auto-ranks/build-auto-rank-report", () => ({
  buildAutoRankReport: jest.fn(),
}));
jest.mock("@sentry/nextjs");

// MANAGE_ROLES is bit 28
const manageRoles = String(2 ** 28);

async function readEvents(response: Response) {
  return (await response.text())
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as AutoRankStreamEvent);
}

beforeEach(() => {
  jest.mocked(auth as jest.Mock).mockResolvedValue({ user: { permissions: manageRoles } });
});

it("returns 404 to users who cannot moderate", async () => {
  jest.mocked(auth as jest.Mock).mockResolvedValue({ user: { permissions: "0" } });

  const response = await GET();

  expect(response.status).toBe(404);
  expect(buildAutoRankReport).not.toHaveBeenCalled();
});

it("streams progress, then the rows without their verified input", async () => {
  jest.mocked(buildAutoRankReport).mockImplementation(({ onProgress } = {}) => {
    onProgress?.(0, 1);
    onProgress?.(1, 1);

    return Promise.resolve({
      notableItems: [],
      rows: [{ rsn: "Iron Tyson", verified: { input: {} } as never }],
    });
  });

  const events = await readEvents(await GET());

  expect(events).toEqual([
    { type: "progress", completed: 0, total: 1 },
    { type: "progress", completed: 1, total: 1 },
    { type: "result", rows: [{ rsn: "Iron Tyson" }] },
  ]);
});

it("streams an error event, and reports it, when the report fails", async () => {
  const error = new Error("Temple is down");

  jest.mocked(buildAutoRankReport).mockRejectedValue(error);

  expect(await readEvents(await GET())).toEqual([{ type: "error" }]);
  expect(Sentry.captureException).toHaveBeenCalledWith(error);
});
