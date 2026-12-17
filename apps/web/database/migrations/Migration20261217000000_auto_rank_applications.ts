import { Migration } from "@mikro-orm/migrations";

export class Migration20261217000000_auto_rank_applications extends Migration {
  override name = "Migration20261217000000_auto_rank_applications";

  override up(): void | Promise<void> {
    this.addSql(`alter table "osrs_account" drop column "last_notified_rank";`);

    this.addSql(
      `update "rank_submission" set "metadata" = "metadata" || '{"source":"User"}'::jsonb;`,
    );

    this.addSql(
      `create table "job_lock" ("name" text not null, "token" uuid not null, "expires_at" timestamptz not null, primary key ("name"));`,
    );
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "job_lock" cascade;`);

    this.addSql(`update "rank_submission" set "metadata" = "metadata" - 'source';`);

    this.addSql(`alter table "osrs_account" add "last_notified_rank" varchar(255) null;`);
  }
}
