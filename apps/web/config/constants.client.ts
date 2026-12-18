import { z } from "zod";
import { Rank } from "./enums";

const ClientConfigSchema = z.object({
  publicUrl: z.string(),
  temple: z.object({
    baseUrl: z.literal("https://templeosrs.com"),
  }),
  runeProfile: z.object({
    baseUrl: z.literal("https://runeprofile.com"),
    apiBaseUrl: z.literal("https://api.runeprofile.com/v1"),
    userAgent: z.literal("Irons-Tavern-Rank-Calculator (Discord @joemckie)"),
  }),
  ranks: z.object({
    leaders: z.array(Rank).nonempty(),
    unranked: Rank,
  }),
  wiki: z.object({
    baseUrl: z.literal("https://oldschool.runescape.wiki"),
    userAgent: z.literal("Irons-Tavern-Rank-Calculator (Discord @joemckie)"),
    queryLimit: z.number().min(1).max(5000),
  }),
  wikiSync: z.object({
    baseUrl: z.literal("https://sync.runescape.wiki"),
  }),
  discord: z.object({
    baseUrl: z.literal("https://discord.com/api/v10"),
  }),
});

export const clientConstants = ClientConfigSchema.parse({
  publicUrl: process.env.NEXT_PUBLIC_URL,
  temple: {
    baseUrl: "https://templeosrs.com",
  },
  runeProfile: {
    baseUrl: "https://runeprofile.com",
    apiBaseUrl: "https://api.runeprofile.com/v1",
    userAgent: "Irons-Tavern-Rank-Calculator (Discord @joemckie)",
  },
  ranks: {
    leaders: ["Owner", "Deputy Owner", "Artisan"],
    unranked: "Air",
  },
  wiki: {
    baseUrl: "https://oldschool.runescape.wiki",
    userAgent: "Irons-Tavern-Rank-Calculator (Discord @joemckie)",
    queryLimit: 5000,
  },
  wikiSync: {
    baseUrl: "https://sync.runescape.wiki",
  },
  discord: {
    baseUrl: "https://discord.com/api/v10",
  },
});
