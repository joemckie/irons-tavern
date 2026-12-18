import { User } from "./database/entities/user.entity";
import {
  RankSubmission,
  RankSubmissionDiff,
  RankSubmissionMetadata,
} from "./database/entities/rank-submission.entity";
import { OSRSAccount } from "./database/entities/osrs-account";
import { DraftRankSubmission } from "./database/entities/draft-rank-submission.entity";
import { JobLock } from "./database/entities/job-lock.entity";
import { PlayerGameMode } from "./database/entities/player-game-mode.entity";
import { defineConfig } from "@mikro-orm/postgresql";
import { Migrator } from "@mikro-orm/migrations";
import { Migration20261110135542_initial } from "./database/migrations/Migration20261110135542_initial";
import { Migration20261110141116_rank_calculator } from "./database/migrations/Migration20261110141116_rank_calculator";
import { Migration20261217000000_auto_rank_applications } from "./database/migrations/Migration20261217000000_auto_rank_applications";
import { Migration20261218000000_runeprofile_collection_log } from "./database/migrations/Migration20261218000000_runeprofile_collection_log";
import { Migration20261218100000_runeprofile_achievement_data } from "./database/migrations/Migration20261218100000_runeprofile_achievement_data";

export default defineConfig({
  clientUrl: process.env.DATABASE_URL,
  debug: process.env.NODE_ENV !== "production",
  entities: [
    OSRSAccount,
    User,
    RankSubmission,
    RankSubmissionMetadata,
    RankSubmissionDiff,
    DraftRankSubmission,
    PlayerGameMode,
    JobLock,
  ],
  extensions: [Migrator],
  migrations: {
    path: "./database/migrations",
    migrationsList: [
      Migration20261110135542_initial,
      Migration20261110141116_rank_calculator,
      Migration20261217000000_auto_rank_applications,
      Migration20261218000000_runeprofile_collection_log,
      Migration20261218100000_runeprofile_achievement_data,
    ],
  },
});
