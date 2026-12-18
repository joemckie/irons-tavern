import { z } from "zod";

const RuneProfileCollectionLogResponse = z.object({
  obtained: z.number().nonnegative(),
  total: z.number().nonnegative(),
  tabs: z.array(
    z.object({
      pages: z.array(
        z.object({
          items: z.array(z.object({ name: z.string().min(1), quantity: z.number().nonnegative() })),
        }),
      ),
    }),
  ),
});

const RuneProfileQuest = z.object({
  name: z.string().min(1),
  state: z.enum(["not_started", "in_progress", "finished"]),
});

const RuneProfileAchievementDiaryArea = z.object({
  area: z.string().min(1),
  tiers: z.array(
    z.object({
      tier: z.string().min(1),
      completed: z.number().nonnegative(),
      total: z.number().nonnegative(),
    }),
  ),
});

/** Only the parts of `/accounts/{username}/full` the rank calculator uses */
export const RuneProfileFullProfile = z.object({
  quests: z.array(RuneProfileQuest),
  achievementDiaries: z.array(RuneProfileAchievementDiaryArea),
  collectionLog: RuneProfileCollectionLogResponse,
});

export type RuneProfileFullProfile = z.infer<typeof RuneProfileFullProfile>;

export const RuneProfileCombatAchievementTasks = z.object({
  data: z.array(
    z.object({
      /** The in-game task ID, the same IDs WikiSync returns */
      index: z.number().nonnegative(),
      completed: z.boolean(),
    }),
  ),
});
