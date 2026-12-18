import { UniqueConstraintViolationException } from "@mikro-orm/core";
import { ActionError } from "@/app/action-error";
import { initORM } from "@/database/db";
import { OSRSAccount } from "@/database/entities/osrs-account";
import { User } from "@/database/entities/user.entity";
import { fetchPlayerMeta } from "../../data-sources/fetch-player-meta";
import { fetchTemplePlayerStats } from "../../data-sources/fetch-temple-player-stats";

interface PersistPlayerAccountInput {
  userId: string;
  userName: string;
  playerName: string;
  joinDate: Date;
  isMobileOnly: boolean;
}

/**
 * Saves an RSN against a user, as when a user adds a character in the rank calculator.
 * Throws an `ActionError` if the user has already registered the account.
 */
export async function persistPlayerAccount({
  userId,
  userName,
  playerName,
  joinDate,
  isMobileOnly,
}: PersistPlayerAccountInput) {
  const [playerMeta, playerStats] = await Promise.all([
    fetchPlayerMeta(playerName),
    fetchTemplePlayerStats(playerName, false),
  ]);

  const maybeFormattedPlayerName = playerMeta?.rsn ?? playerStats?.info.Username ?? playerName;

  const { em } = await initORM();

  try {
    const user = await em.upsert(User, {
      discordId: userId,
      name: userName,
    });

    em.create(OSRSAccount, {
      user,
      name: maybeFormattedPlayerName,
      joinDate,
      isMobileOnly,
    });

    await em.flush();
  } catch (error) {
    if (error instanceof UniqueConstraintViolationException) {
      throw new ActionError("You have already registered this account");
    }

    throw error;
  }

  return { playerName: maybeFormattedPlayerName };
}
