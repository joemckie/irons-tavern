import * as Sentry from "@sentry/nextjs";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { serverConstants } from "@/config/constants.server";
import { withRequestContext } from "@/database/db";
import { ActionError } from "@/app/action-error";
import { PlayerName } from "@/app/schemas/player";
import { persistPlayerAccount } from "@/app/rank-calculator/players/utils/persist-player-account";
import { assertUniquePlayerRecord } from "@/app/rank-calculator/players/validation/assert-unique-player-record";
import { validatePlayerExists } from "@/app/rank-calculator/players/validation/player-validation";
import { StatusCodes } from "http-status-codes";

const AddPlayerRequest = z.object({
  rsn: PlayerName.min(1),
  discordId: z.string().min(1),
  userName: z.string().min(1),
  joinDate: z.coerce
    .date()
    .max(new Date())
    .optional()
    .transform((date) => date ?? new Date()),
  isMobileOnly: z.boolean().optional().default(false),
});

export async function POST(request: NextRequest) {
  const { discordBotSecret } = serverConstants;
  const authorization = request.headers.get("authorization");

  if (!discordBotSecret || authorization !== `Bearer ${discordBotSecret}`) {
    return NextResponse.json({ success: false }, { status: 401 });
  }

  let json: unknown;

  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ success: false, reason: "Invalid JSON" }, { status: 400 });
  }

  const parsed = AddPlayerRequest.safeParse(json);

  if (!parsed.success) {
    return NextResponse.json(
      { success: false, reason: "Invalid request", issues: z.flattenError(parsed.error) },
      { status: 400 },
    );
  }

  const { rsn, discordId, userName, joinDate, isMobileOnly } = parsed.data;

  try {
    // Like the server actions, give this request its own forked entity manager:
    // MikroORM refuses to use the global one outside a request context.
    return await withRequestContext(() =>
      addPlayer({ rsn, discordId, userName, joinDate, isMobileOnly }),
    );
  } catch (error) {
    if (error instanceof ActionError) {
      return NextResponse.json({ success: false, reason: error.message }, { status: 409 });
    }

    Sentry.captureException(error);
    return NextResponse.json({ success: false }, { status: 500 });
  }
}

async function addPlayer({
  rsn,
  discordId,
  userName,
  joinDate,
  isMobileOnly,
}: z.infer<typeof AddPlayerRequest>) {
  if (!(await validatePlayerExists(rsn))) {
    return NextResponse.json(
      { success: false, reason: "Invalid player name" },
      { status: StatusCodes.UNPROCESSABLE_ENTITY },
    );
  }

  if (!(await assertUniquePlayerRecord(discordId, rsn))) {
    return NextResponse.json(
      { success: false, reason: "Account already registered" },
      { status: 409 },
    );
  }

  const { playerName } = await persistPlayerAccount({
    userId: discordId,
    userName,
    playerName: rsn,
    joinDate,
    isMobileOnly,
  });

  return NextResponse.json({ success: true, rsn: playerName }, { status: 201 });
}
