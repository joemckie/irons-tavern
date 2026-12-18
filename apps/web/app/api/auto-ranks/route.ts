import * as Sentry from "@sentry/nextjs";
import { omit } from "lodash";
import { auth } from "@/auth";
import { buildAutoRankReport } from "@/app/rank-calculator/auto-ranks/build-auto-rank-report";
import type { AutoRankStreamEvent } from "@/app/rank-calculator/auto-ranks/auto-rank-stream";
import { userCanModerateSubmission } from "@/app/rank-calculator/view/[submissionId]/utils/user-can-moderate-submission";

// The report makes a WikiSync request per member, so it outlasts the 15s default
export const maxDuration = 300;

/**
 * Streams the auto-rank report as newline-delimited JSON: progress events while members
 * are checked, then a single result (or error) event.
 */
export async function GET() {
  const session = await auth();

  if (!userCanModerateSubmission(session?.user?.permissions)) {
    return new Response(null, { status: 404 });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      function send(event: AutoRankStreamEvent) {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      }

      try {
        const { rows } = await buildAutoRankReport({
          onProgress: (completed, total) => send({ type: "progress", completed, total }),
        });

        send({ type: "result", rows: rows.map((row) => omit(row, "verified")) });
      } catch (error) {
        Sentry.captureException(error);
        send({ type: "error" });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" },
  });
}
