import { Migration } from "@mikro-orm/migrations";

export class Migration20261218100000_runeprofile_achievement_data extends Migration {
  override name = "Migration20261218100000_runeprofile_achievement_data";

  override up(): void | Promise<void> {
    this.addSql(
      `update "rank_submission" set "metadata" = "metadata" || '{"hasRuneProfileAchievementData":false}'::jsonb;`,
    );
  }

  override down(): void | Promise<void> {
    this.addSql(
      `update "rank_submission" set "metadata" = "metadata" - 'hasRuneProfileAchievementData';`,
    );
  }
}
