import * as Sentry from "@sentry/nextjs";
import type { z } from "zod";
import { clientConstants } from "@/config/constants.client";
import { serverConstants } from "@/config/constants.server";
import {
  RuneProfileCombatAchievementTasks,
  RuneProfileFullProfile,
} from "@/app/schemas/runeprofile-api";
import { DiaryLocation, DiaryTier } from "@/app/schemas/osrs";
import { QuestStatus } from "@/app/schemas/wiki";
import type { AchievementDiaryMap } from "@/app/schemas/rank-calculator";
import type { PlayerProgress } from "./player-progress";

const defaultRetryDelaysMs = [2000, 5000, 10000];
// Keeps one rate-limited request from holding up the whole auto-rank report
const defaultMaxRetryAfterMs = 10000;

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface RequestOptions {
  retryDelaysMs?: number[];
  maxRetryAfterMs?: number;
  /** Wraps every request attempt, including retries, e.g. to rate limit them */
  schedule?: <T>(request: () => Promise<T>) => Promise<T>;
}

interface ProfileRequestOptions extends RequestOptions {
  /**
   * Also fetch the individual combat achievement tasks, which `/full` doesn't include.
   * Only needed when RuneProfile stands in for WikiSync.
   */
  includeCombatAchievements: boolean;
}

/**
 * Returns null only for a 404. Rate limiting (429) is retried, and anything else, including
 * running out of retries, throws so callers can tell an outage apart from a player with no data.
 */
async function requestRuneProfile<T extends z.ZodType>(
  path: string,
  schema: T,
  {
    retryDelaysMs = defaultRetryDelaysMs,
    maxRetryAfterMs = defaultMaxRetryAfterMs,
    schedule = (request) => request(),
  }: RequestOptions,
): Promise<z.infer<T> | null> {
  for (let attempt = 0; ; attempt++) {
    const response = await schedule(() =>
      fetch(`${clientConstants.runeProfile.apiBaseUrl}${path}`, {
        headers: {
          "User-Agent": clientConstants.runeProfile.userAgent,
          ...(serverConstants.runeProfile.apiKey && {
            "X-API-Key": serverConstants.runeProfile.apiKey,
          }),
        },
      }),
    );

    if (response.status === 404) {
      return null;
    }

    if (response.status === 429 && attempt < retryDelaysMs.length) {
      const retryAfterSeconds = Number(response.headers.get("Retry-After"));

      await wait(
        Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
          ? Math.min(retryAfterSeconds * 1000, maxRetryAfterMs)
          : retryDelaysMs[attempt],
      );

      continue;
    }

    if (!response.ok) {
      throw new Error(`RuneProfile request to ${path} failed with status ${response.status}`);
    }

    return schema.parse(await response.json());
  }
}

function parseCollectionLog({ obtained, tabs }: RuneProfileFullProfile["collectionLog"]) {
  return {
    total_collections_finished: obtained,
    // An item can be listed on several pages, so keep the highest count for each name
    items: [
      ...tabs
        .flatMap(({ pages }) => pages)
        .flatMap(({ items }) => items)
        .reduce((acc, { name, quantity }) => {
          acc.set(name, Math.max(acc.get(name) ?? 0, quantity));

          return acc;
        }, new Map<string, number>()),
    ].map(([name, count]) => ({ name, count })),
  };
}

export type RuneProfileCollectionLog = ReturnType<typeof parseCollectionLog>;

const questStatuses = {
  not_started: QuestStatus.enum.NotStarted,
  in_progress: QuestStatus.enum.Started,
  finished: QuestStatus.enum.Completed,
} as const;

/** RuneProfile only tracks Recipe for Disaster as a whole, where WikiSync also lists its subquests */
const recipeForDisasterSubquests = [
  "Recipe for Disaster - Another Cook's Quest",
  "Recipe for Disaster - Culinaromancer",
  "Recipe for Disaster - Evil Dave",
  "Recipe for Disaster - King Awowogei",
  "Recipe for Disaster - Lumbridge Guide",
  "Recipe for Disaster - Mountain Dwarf",
  "Recipe for Disaster - Pirate Pete",
  "Recipe for Disaster - Sir Amik Varze",
  "Recipe for Disaster - Skrach Uglogwee",
  "Recipe for Disaster - Wartface & Bentnoze",
];

function parseQuests(quests: RuneProfileFullProfile["quests"]) {
  const statuses: Record<string, QuestStatus> = Object.fromEntries(
    quests.map(({ name, state }) => [name, questStatuses[state]]),
  );

  // Every subquest is done once the whole quest is, which is all the Quest cape needs
  if (statuses["Recipe for Disaster"] === QuestStatus.enum.Completed) {
    for (const subquest of recipeForDisasterSubquests) {
      statuses[subquest] = QuestStatus.enum.Completed;
    }
  }

  return statuses;
}

function parseAchievementDiaries(areas: RuneProfileFullProfile["achievementDiaries"]) {
  const diaries = Object.fromEntries(
    DiaryLocation.options.map((location) => [location, DiaryTier.enum.None]),
  ) as AchievementDiaryMap;

  for (const { area, tiers } of areas) {
    const location = DiaryLocation.safeParse(area);

    if (!location.success) {
      continue;
    }

    // Mirrors the WikiSync parser: the highest completed tier wins
    for (const tierName of DiaryTier.exclude(["None"]).options) {
      const tier = tiers.find(({ tier: name }) => name === tierName);

      if (tier && tier.total > 0 && tier.completed >= tier.total) {
        diaries[location.data] = tierName;
      }
    }
  }

  return diaries;
}

/**
 * Requests a player's RuneProfile, used as a fallback for a missing TempleOSRS collection log
 * and for missing WikiSync data. Returns null when the player has no RuneProfile.
 */
export async function requestRuneProfileProfile(
  player: string,
  { includeCombatAchievements, ...options }: ProfileRequestOptions,
) {
  const username = encodeURIComponent(player);
  const profile = await requestRuneProfile(
    `/accounts/${username}/full`,
    RuneProfileFullProfile,
    options,
  );

  if (!profile) {
    return null;
  }

  const tasks = includeCombatAchievements
    ? await requestRuneProfile(
        `/accounts/${username}/combat-achievements/tasks`,
        RuneProfileCombatAchievementTasks,
        options,
      )
    : null;

  const achievements: PlayerProgress | null = tasks
    ? {
        achievementDiaries: parseAchievementDiaries(profile.achievementDiaries),
        quests: parseQuests(profile.quests),
        // RuneProfile doesn't track music, so the Music cape can't be verified from it
        musicTracks: null,
        combatAchievements: tasks.data
          .filter(({ completed }) => completed)
          .map(({ index }) => index),
      }
    : null;

  return { collectionLog: parseCollectionLog(profile.collectionLog), achievements };
}

export type RuneProfileProfile = NonNullable<Awaited<ReturnType<typeof requestRuneProfileProfile>>>;

/**
 * The rank calculator's fallback: returns null when the player has no RuneProfile
 * or the request fails.
 */
export async function fetchRuneProfileProfile(player: string, options: ProfileRequestOptions) {
  try {
    return await requestRuneProfileProfile(player, options);
  } catch (error) {
    Sentry.captureException(error);

    return null;
  }
}
