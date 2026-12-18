import * as Sentry from "@sentry/nextjs";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { serverConstants } from "@/config/constants.server";
import { withRequestContext } from "@/database/db";
import { OSRSAccount } from "@/database/entities/osrs-account";
import type { EntityManager } from "@mikro-orm/postgresql";
import { ActionError } from "@/app/action-error";
import { PlayerName } from "@/app/schemas/player";
import { persistPlayerAccount } from "@/app/rank-calculator/players/utils/persist-player-account";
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
    return await withRequestContext((em) =>
      addPlayer(em, { rsn, discordId, userName, joinDate, isMobileOnly }),
    );
  } catch (error) {
    Sentry.captureException(error);
    return NextResponse.json({ success: false }, { status: 500 });
  }
}

function alreadyRegistered(account: OSRSAccount) {
  return NextResponse.json(
    { success: true, created: false, rsn: account.name },
    { status: StatusCodes.OK },
  );
}

/**
 * Finds the user's account for this RSN. The name column is citext, so this
 * ignores case, matching how the rank calculator detects duplicates.
 */
function findExistingAccount(em: EntityManager, discordId: string, rsn: string) {
  return em.findOne(OSRSAccount, { user: discordId, name: rsn });
}

async function addPlayer(
  em: EntityManager,
  { rsn, discordId, userName, joinDate, isMobileOnly }: z.infer<typeof AddPlayerRequest>,
) {
  // Players who already added this RSN in the rank calculator keep their existing
  // account (and its join date, rank and submissions) untouched.
  const existing = await findExistingAccount(em, discordId, rsn);

  if (existing) {
    return alreadyRegistered(existing);
  }

  if (!(await validatePlayerExists(rsn))) {
    return NextResponse.json(
      { success: false, reason: "Invalid player name" },
      { status: StatusCodes.UNPROCESSABLE_ENTITY },
    );
  }

  try {
    const { playerName } = await persistPlayerAccount({
      userId: discordId,
      userName,
      playerName: rsn,
      joinDate,
      isMobileOnly,
    });

    return NextResponse.json(
      { success: true, created: true, rsn: playerName },
      { status: StatusCodes.CREATED },
    );
  } catch (error) {
    if (!(error instanceof ActionError)) {
      throw error;
    }

    // The account was registered between the lookup above and the insert.
    const account = await findExistingAccount(em, discordId, rsn);
    if (!account) {
      throw error;
    }

    return alreadyRegistered(account);
  }
}
