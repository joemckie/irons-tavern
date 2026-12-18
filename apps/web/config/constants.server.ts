import "server-only";
import { z } from "zod";

const ServerConfigSchema = z.object({
  zeplo: z.object({
    apiKey: z.string(),
    url: z.string(),
  }),
  temple: z.object({
    groupName: z.string(),
    groupId: z.string(),
    groupKey: z.string(),
    privateGroup: z.string(),
  }),
  runeProfile: z.object({
    /** Optional: without a key RuneProfile limits requests to 30/min, and 120/min with one */
    apiKey: z
      .string()
      .transform((key) => (key.length > 0 ? key : undefined))
      .optional(),
  }),
  databaseUrl: z.url(),
  cronSecret: z.string().min(1),
  discordBotSecret: z.string().min(1),
  discord: z.object({
    token: z.string(),
    guildId: z.string(),
    channelId: z.string(),
  }),
});

export const serverConstants = ServerConfigSchema.parse({
  zeplo: {
    apiKey: process.env.ZEPLO_API_KEY,
    url: process.env.ZEPLO_URL,
  },
  temple: {
    groupName: process.env.TEMPLE_GROUP_NAME,
    groupId: process.env.TEMPLE_GROUP_ID,
    groupKey: process.env.TEMPLE_GROUP_KEY,
    privateGroup: process.env.TEMPLE_PRIVATE_GROUP,
  },
  runeProfile: {
    apiKey: process.env.RUNEPROFILE_API_KEY,
  },
  databaseUrl: process.env.DATABASE_URL,
  cronSecret: process.env.CRON_SECRET,
  discordBotSecret: process.env.DISCORD_BOT_SECRET,
  discord: {
    token: process.env.DISCORD_TOKEN,
    guildId: process.env.DISCORD_GUILD_ID,
    channelId: process.env.DISCORD_CHANNEL_ID,
  },
});
