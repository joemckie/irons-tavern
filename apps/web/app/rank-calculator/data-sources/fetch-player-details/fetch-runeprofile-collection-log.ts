import * as Sentry from "@sentry/nextjs";
import { clientConstants } from "@/config/constants.client";
import { RuneProfileCollectionLogResponse } from "@/app/schemas/runeprofile-api";

/**
 * Fetches a player's collection log from RuneProfile, used as a fallback when TempleOSRS has none.
 * Returns null when the player has no RuneProfile or the request fails.
 */
export async function fetchRuneProfileCollectionLog(player: string) {
  try {
    const response = await fetch(
      `${clientConstants.runeProfile.apiBaseUrl}/accounts/${encodeURIComponent(player)}/collection-log`,
    );

    if (!response.ok) {
      if (response.status !== 404) {
        Sentry.captureMessage(`RuneProfile collection log request failed (${response.status})`);
      }

      return null;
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
  } catch (error) {
    Sentry.captureException(error);

    return null;
  }
}
