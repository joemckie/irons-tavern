import { Migration } from "@mikro-orm/migrations";

export class Migration20261218000000_runeprofile_collection_log extends Migration {
  override name = "Migration20261218000000_runeprofile_collection_log";

  override up(): void | Promise<void> {
    this.addSql(
      `update "rank_submission" set "metadata" = "metadata" || '{"hasRuneProfileCollectionLog":false}'::jsonb;`,
    );
  }

  override down(): void | Promise<void> {
    this.addSql(
      `update "rank_submission" set "metadata" = "metadata" - 'hasRuneProfileCollectionLog';`,
    );
  }
}
