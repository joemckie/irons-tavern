import type { AchievementDiaryMap } from "@/app/schemas/rank-calculator";
import type { QuestStatus, WikiSyncResponse } from "@/app/schemas/wiki";
import { parseAchievementDiaries } from "./utils/parse-achievement-diaries";

/**
 * Quests, diaries, music tracks and combat achievements, from WikiSync or the RuneProfile fallback.
 */
export interface PlayerProgress {
  achievementDiaries: AchievementDiaryMap;
  /** Quest name → status. A quest missing from the map is treated as not completed. */
  quests: Record<string, QuestStatus>;
  /** Null when the source doesn't track music, so the Music cape can't be verified */
  musicTracks: Record<string, boolean> | null;
  /** Completed combat achievement task IDs */
  combatAchievements: number[];
}

export function playerProgressFromWikiSync(wikiSyncData: WikiSyncResponse): PlayerProgress {
  return {
    achievementDiaries: parseAchievementDiaries(wikiSyncData.achievement_diaries),
    quests: wikiSyncData.quests,
    musicTracks: wikiSyncData.music_tracks,
    combatAchievements: wikiSyncData.combat_achievements,
  };
}
