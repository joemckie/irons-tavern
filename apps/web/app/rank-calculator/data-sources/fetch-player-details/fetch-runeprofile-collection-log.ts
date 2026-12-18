import * as Sentry from "@sentry/nextjs";
import { clientConstants } from "@/config/constants.client";
import { serverConstants } from "@/config/constants.server";
import { RuneProfileCollectionLogResponse } from "@/app/schemas/runeprofile-api";

const defaultRetryDelaysMs = [2000, 5000, 10000];
// Keeps one rate-limited request from holding up the whole auto-rank report
const defaultMaxRetryAfterMs = 10000;

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface RequestOptions {
  retryDelaysMs?: number[];
  maxRetryAfterMs?: number;
}

/**
 * Requests a player's collection log from RuneProfile.
 *
 * Returns null only when the player has no RuneProfile (404). Rate limiting (429) is retried,
 * and anything else, including running out of retries, throws so callers can tell an outage
 * or rate limit apart from a player with no data.
 */
export async function requestRuneProfileCollectionLog(
  player: string,
  {
    retryDelaysMs = defaultRetryDelaysMs,
    maxRetryAfterMs = defaultMaxRetryAfterMs,
  }: RequestOptions = {},
) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(
      `${clientConstants.runeProfile.apiBaseUrl}/accounts/${encodeURIComponent(player)}/collection-log`,
      {
        headers: {
          "User-Agent": clientConstants.runeProfile.userAgent,
          ...(serverConstants.runeProfile.apiKey && {
            "X-API-Key": serverConstants.runeProfile.apiKey,
          }),
        },
      },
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
      throw new Error(
        `RuneProfile collection log request for ${player} failed with status ${response.status}`,
      );
    }

    const { obtained, tabs } = RuneProfileCollectionLogResponse.parse(await response.json());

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
}

export type RuneProfileCollectionLog = NonNullable<
  Awaited<ReturnType<typeof requestRuneProfileCollectionLog>>
>;

/**
 * Fallback for the rank calculator when TempleOSRS has no collection log.
 * Returns null when the player has no RuneProfile or the request fails.
 */
export async function fetchRuneProfileCollectionLog(player: string, options?: RequestOptions) {
  try {
    return await requestRuneProfileCollectionLog(player, options);
  } catch (error) {
    Sentry.captureException(error);

    return null;
  }
}
