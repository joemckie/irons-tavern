import { RankSubmissionMetadata } from "@/app/schemas/rank-calculator";
import { createContext, PropsWithChildren, useContext, useMemo } from "react";

interface ModerationProps extends Pick<
  RankSubmissionMetadata,
  | "hasTemplePlayerStats"
  | "hasWikiSyncData"
  | "hasRuneProfileAchievementData"
  | "hasTempleCollectionLog"
  | "hasRuneProfileCollectionLog"
  | "isTempleCollectionLogOutdated"
> {
  isModerator: boolean;
  actionedByUsername: string | null;
}

const ModerationContext = createContext<ModerationProps>({
  actionedByUsername: "",
  hasTemplePlayerStats: false,
  hasTempleCollectionLog: false,
  hasRuneProfileCollectionLog: false,
  hasWikiSyncData: false,
  hasRuneProfileAchievementData: false,
  isModerator: false,
  isTempleCollectionLogOutdated: false,
});

export function ModerationProvider({
  children,
  isModerator,
  hasTemplePlayerStats,
  hasTempleCollectionLog,
  hasRuneProfileCollectionLog,
  hasWikiSyncData,
  hasRuneProfileAchievementData,
  actionedByUsername,
  isTempleCollectionLogOutdated,
}: PropsWithChildren<ModerationProps>) {
  const value = useMemo<ModerationProps>(
    () => ({
      isModerator,
      hasTemplePlayerStats,
      hasTempleCollectionLog,
      hasRuneProfileCollectionLog,
      hasWikiSyncData,
      hasRuneProfileAchievementData,
      actionedByUsername,
      isTempleCollectionLogOutdated,
    }),
    [
      isModerator,
      hasTempleCollectionLog,
      hasRuneProfileCollectionLog,
      hasTemplePlayerStats,
      hasWikiSyncData,
      hasRuneProfileAchievementData,
      actionedByUsername,
      isTempleCollectionLogOutdated,
    ],
  );

  return <ModerationContext.Provider value={value}>{children}</ModerationContext.Provider>;
}

export function useModeration() {
  const context = useContext(ModerationContext);

  if (!context) {
    throw new Error("useModeration must be used inside ModerationContext");
  }

  return context;
}
