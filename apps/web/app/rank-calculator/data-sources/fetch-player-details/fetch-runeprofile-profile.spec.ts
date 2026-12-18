/** @jest-environment node */

import { http, HttpResponse } from "msw";
import { clientConstants } from "@/config/constants.client";
import { server } from "@/mocks/server";
import { fetchRuneProfileProfile, requestRuneProfileProfile } from "./fetch-runeprofile-profile";

const fullUrl = "https://api.runeprofile.com/v1/accounts/:username/full";
const tasksUrl = "https://api.runeprofile.com/v1/accounts/:username/combat-achievements/tasks";
const noDelays = { retryDelaysMs: [0, 0, 0] };

function diaryTiers(completedTiers: number) {
  return ["Easy", "Medium", "Hard", "Elite"].map((tier, index) => ({
    tier,
    completed: index < completedTiers ? 10 : 3,
    total: 10,
  }));
}

const fullProfile = {
  quests: [
    { id: 1, name: "Recipe for Disaster", points: 10, type: "members", state: "finished" },
    { id: 2, name: "Mage Arena II", points: 0, type: "mini", state: "in_progress" },
    { id: 3, name: "Dragon Slayer II", points: 5, type: "members", state: "not_started" },
  ],
  achievementDiaries: [
    { areaId: 1, area: "Ardougne", tiers: diaryTiers(4) },
    { areaId: 2, area: "Desert", tiers: diaryTiers(2) },
    { areaId: 3, area: "Somewhere new", tiers: diaryTiers(4) },
  ],
  collectionLog: {
    obtained: 3,
    total: 1500,
    tabs: [
      {
        name: "Bosses",
        obtained: 2,
        total: 10,
        pages: [
          {
            name: "Zulrah",
            obtained: 2,
            total: 5,
            items: [
              { id: 1, name: "Tanzanite fang", quantity: 1 },
              { id: 2, name: "Pet snakeling", quantity: 2 },
            ],
          },
        ],
      },
      {
        name: "Other",
        obtained: 1,
        total: 5,
        pages: [
          {
            name: "Misc",
            obtained: 1,
            total: 5,
            items: [{ id: 2, name: "Pet snakeling", quantity: 1 }],
          },
        ],
      },
    ],
  },
};

const tasks = {
  totalPoints: 10,
  tierReached: "Easy",
  data: [
    { index: 147, completed: true },
    { index: 538, completed: false },
    { index: 12, completed: true },
  ],
};

function serve({ full = () => HttpResponse.json(fullProfile) }: { full?: () => Response } = {}) {
  const requests: { path: string; headers: Headers }[] = [];

  server.use(
    http.get(fullUrl, ({ request }) => {
      requests.push({ path: new URL(request.url).pathname, headers: request.headers });

      return full();
    }),
    http.get(tasksUrl, ({ request }) => {
      requests.push({ path: new URL(request.url).pathname, headers: request.headers });

      return HttpResponse.json(tasks);
    }),
  );

  return requests;
}

describe("requestRuneProfileProfile", () => {
  it("flattens the collection log into a name and count list", async () => {
    serve();

    const profile = await requestRuneProfileProfile("Iron Tyson", {
      includeCombatAchievements: false,
    });

    expect(profile?.collectionLog).toEqual({
      total_collections_finished: 3,
      items: [
        { name: "Tanzanite fang", count: 1 },
        { name: "Pet snakeling", count: 2 },
      ],
    });
  });

  it("skips the combat achievement tasks, and the achievement data, unless asked for", async () => {
    const requests = serve();

    const profile = await requestRuneProfileProfile("Iron Tyson", {
      includeCombatAchievements: false,
    });

    expect(requests.map(({ path }) => path)).toEqual(["/v1/accounts/Iron%20Tyson/full"]);
    expect(profile?.achievements).toBeNull();
  });

  it("converts quests, diaries and combat achievements", async () => {
    const requests = serve();

    const profile = await requestRuneProfileProfile("Iron Tyson", {
      includeCombatAchievements: true,
    });

    expect(requests.map(({ path }) => path)).toEqual([
      "/v1/accounts/Iron%20Tyson/full",
      "/v1/accounts/Iron%20Tyson/combat-achievements/tasks",
    ]);
    expect(profile?.achievements).toMatchObject({
      musicTracks: null,
      combatAchievements: [147, 12],
      achievementDiaries: { Ardougne: "Elite", Desert: "Medium", Falador: "None" },
      quests: {
        "Recipe for Disaster": 2,
        // Subquests are inferred from the finished quest
        "Recipe for Disaster - Culinaromancer": 2,
        "Mage Arena II": 1,
        "Dragon Slayer II": 0,
      },
    });
  });

  it("leaves Recipe for Disaster subquests out until the whole quest is finished", async () => {
    serve({
      full: () =>
        HttpResponse.json({
          ...fullProfile,
          quests: [
            {
              id: 1,
              name: "Recipe for Disaster",
              points: 10,
              type: "members",
              state: "in_progress",
            },
          ],
        }),
    });

    const profile = await requestRuneProfileProfile("Iron Tyson", {
      includeCombatAchievements: true,
    });

    expect(profile?.achievements?.quests).toEqual({ "Recipe for Disaster": 1 });
  });

  it("identifies itself with the configured User-Agent, and no API key when none is set", async () => {
    const requests = serve();

    await requestRuneProfileProfile("Iron Tyson", { includeCombatAchievements: true });

    for (const { headers } of requests) {
      expect(headers.get("user-agent")).toBe(clientConstants.runeProfile.userAgent);
      expect(headers.has("x-api-key")).toBe(false);
    }
  });

  it("returns null when the player has no RuneProfile", async () => {
    serve({ full: () => new HttpResponse(null, { status: 404 }) });

    await expect(
      requestRuneProfileProfile("Iron Tyson", { includeCombatAchievements: true }),
    ).resolves.toBeNull();
  });

  it("runs every request through the schedule option", async () => {
    serve();
    let scheduled = 0;

    await requestRuneProfileProfile("Iron Tyson", {
      includeCombatAchievements: true,
      schedule: (request) => {
        scheduled++;

        return request();
      },
    });

    expect(scheduled).toBe(2);
  });

  describe("rate limiting", () => {
    it("retries when rate limited", async () => {
      let calls = 0;

      serve({
        full: () =>
          ++calls < 3
            ? new HttpResponse(null, { status: 429, headers: { "Retry-After": "0" } })
            : HttpResponse.json(fullProfile),
      });

      await expect(
        requestRuneProfileProfile("Iron Tyson", { includeCombatAchievements: false, ...noDelays }),
      ).resolves.not.toBeNull();
      expect(calls).toBe(3);
    });

    it("throws once the retries run out, rather than reporting no profile", async () => {
      serve({ full: () => new HttpResponse(null, { status: 429 }) });

      await expect(
        requestRuneProfileProfile("Iron Tyson", { includeCombatAchievements: false, ...noDelays }),
      ).rejects.toThrow(/status 429/);
    });
  });
});

describe("fetchRuneProfileProfile", () => {
  it.each([429, 500])("returns null when RuneProfile keeps responding with %i", async (status) => {
    serve({ full: () => new HttpResponse(null, { status }) });

    await expect(
      fetchRuneProfileProfile("Iron Tyson", { includeCombatAchievements: false, ...noDelays }),
    ).resolves.toBeNull();
  });

  it("returns null when the response does not match the schema", async () => {
    serve({ full: () => HttpResponse.json({ nope: true }) });

    await expect(
      fetchRuneProfileProfile("Iron Tyson", { includeCombatAchievements: false }),
    ).resolves.toBeNull();
  });
});
