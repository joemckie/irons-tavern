"use server";

import { authActionClient } from "@/app/safe-action";
import { returnValidationErrors } from "next-safe-action";
import { assertUniquePlayerRecord } from "../../validation/assert-unique-player-record";
import { persistPlayerAccount } from "../../utils/persist-player-account";
import { AddPlayerSchema } from "./add-player-schema";

export const addPlayerAction = authActionClient
  .metadata({ actionName: "add-player-to-account" })
  .inputSchema(AddPlayerSchema)
  .action(
    async ({ parsedInput: { joinDate, playerName, isMobileOnly }, ctx: { userId, userName } }) => {
      const isUsernameUnique = await assertUniquePlayerRecord(userId, playerName);

      if (!isUsernameUnique) {
        returnValidationErrors(AddPlayerSchema, {
          playerName: { _errors: ["You have already registered this account"] },
        });
      }

      await persistPlayerAccount({ userId, userName, playerName, joinDate, isMobileOnly });

      return { playerName };
    },
  );
