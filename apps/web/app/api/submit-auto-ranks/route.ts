import * as Sentry from "@sentry/nextjs";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { serverConstants } from "@/config/constants.server";
import { withRequestContext } from "@/database/db";
import { OSRSAccount } from "@/database/entities/osrs-account";
import { withJobLock } from "@/database/with-job-lock";
import { buildAutoRankReport } from "@/app/rank-calculator/auto-ranks/build-auto-rank-report";
import { fetchApplicationHistory } from "@/app/rank-calculator/auto-ranks/data-sources/fetch-application-history";
import {
  selectAutoRankApplications,
  type AutoRankApplicationCandidate,
} from "@/app/rank-calculator/auto-ranks/select-auto-rank-applications";
import { createRankApplication } from "@/app/rank-calculator/utils/create-rank-application";
import type { RankSubmissionDiff } from "@/app/schemas/rank-calculator";

export const maxDuration = 300;

const JOB_NAME = "submit-auto-ranks";
const LOCK_TTL_SECONDS = 360;

const MaxParam = z.coerce.number().int().positive().default(25);

const emptyDiff: RankSubmissionDiff = {
  achievementDiaries: null,
  acquiredItems: null,
  combatAchievementTier: null,
  collectionLogCount: null,
  totalLevel: null,
  tzhaarCape: null,
  hasBloodTorva: null,
  hasDizanasQuiver: null,
  hasAchievementDiaryCape: null,
  hasMaxCape: null,
};

async function submitCandidate(
  candidate: AutoRankApplicationCandidate,
  notableItems: Awaited<ReturnType<typeof buildAutoRankReport>>["notableItems"],
) {
  const { verified } = candidate;

  return withRequestContext(async (em) => {
    const account = await em.findOneOrFail(OSRSAccount, candidate.accountId);

    return createRankApplication({
      em,
      osrsAccount: account,
      submitterId: candidate.discordId,
      data: { ...verified.input, playerName: account.name, proofLink: null },
      diff: emptyDiff,
      thirdPartyData: {
        hasTemplePlayerStats: true,
        hasTempleCollectionLog: verified.collectionLogSource === "TempleOSRS",
        hasRuneProfileCollectionLog: verified.collectionLogSource === "RuneProfile",
        hasWikiSyncData: verified.achievementDataSource === "WikiSync",
        hasRuneProfileAchievementData: verified.achievementDataSource === "RuneProfile",
        isTempleCollectionLogOutdated: verified.isTempleCollectionLogOutdated,
      },
      notableItems,
      source: "Automatic",
      expectedRank: candidate.calculatedRank,
    });
  });
}

export async function GET(request: NextRequest) {
  const { cronSecret } = serverConstants;
  const authorization = request.headers.get("authorization");
  if (!cronSecret || authorization !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ success: false }, { status: 401 });
  }

  const { searchParams } = request.nextUrl;
  const dryRun = searchParams.get("dry_run") === "true";
  const parsedMax = MaxParam.safeParse(searchParams.get("max") ?? undefined);
  if (!parsedMax.success) {
    return NextResponse.json({ success: false, reason: "Invalid max" }, { status: 400 });
  }
  const limit = parsedMax.data;

  async function run() {
    const { rows, notableItems } = await buildAutoRankReport();

    const accountIds = rows.flatMap((row) =>
      row.isRankUp && row.accountId ? [row.accountId] : [],
    );
    const history = await withRequestContext((em) =>
      fetchApplicationHistory(em, accountIds, notableItems),
    );

    const { candidates, skipped, limitExceeded } = selectAutoRankApplications(rows, history, limit);

    if (limitExceeded) {
      if (!dryRun) {
        Sentry.captureMessage(
          `${JOB_NAME}: ${candidates.length} eligible members exceeds the limit of ${limit}`,
          "error",
        );
      }
      return {
        status: 200,
        body: {
          success: false,
          reason: "Limit exceeded",
          eligible: candidates.map(({ rsn, calculatedRank }) => ({ rsn, rank: calculatedRank })),
          skipped,
        },
      };
    }

    if (dryRun) {
      return {
        status: 200,
        body: {
          success: true,
          dryRun: true,
          wouldCreate: candidates.map(({ rsn, calculatedRank }) => ({
            rsn,
            rank: calculatedRank,
          })),
          skipped,
        },
      };
    }

    const created: { rsn: string; rank: string; autoApproved: boolean }[] = [];
    const failed: { rsn: string; error: string }[] = [];

    for (const candidate of candidates) {
      try {
        const { success, rank, autoApproved } = await submitCandidate(candidate, notableItems);
        if (!success) {
          Sentry.captureMessage(`${JOB_NAME}: failed to save application`, {
            level: "error",
            tags: { rsn: candidate.rsn },
          });
          failed.push({ rsn: candidate.rsn, error: "Save failed" });
          continue;
        }
        created.push({ rsn: candidate.rsn, rank, autoApproved });
      } catch (error) {
        Sentry.captureException(error, { tags: { rsn: candidate.rsn } });
        failed.push({
          rsn: candidate.rsn,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return { status: 200, body: { success: true, created, skipped, failed } };
  }

  try {
    if (dryRun) {
      const { status, body } = await run();
      return NextResponse.json(body, { status });
    }

    const lock = await withJobLock(JOB_NAME, LOCK_TTL_SECONDS, () =>
      Sentry.withMonitor(JOB_NAME, run, {
        schedule: { type: "crontab", value: "0 6 * * *" },
        maxRuntime: 6,
      }),
    );
    if (!lock.acquired) {
      return NextResponse.json({ success: false, reason: "Already running" }, { status: 409 });
    }

    return NextResponse.json(lock.result.body, { status: lock.result.status });
  } catch (error) {
    Sentry.captureException(error);
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
