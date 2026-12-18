/** @jest-environment node */

jest.mock("next/cache", () => ({ cacheLife: jest.fn() }));

import { WikiSyncResponse } from "@/app/schemas/wiki";
import { GroupCollectionLogResponse, GroupMemberInfoResponse } from "@/app/schemas/temple-api";
import { ItemCategory } from "@/app/schemas/items";
import { midGamePlayerFixture } from "@/mocks/wiki-sync";
import {
  collectionLogItemNamesFixture,
  groupCollectionLogFixture,
  groupMemberInfoFixture,
} from "@/mocks/temple-group";
import { server } from "@/mocks/server";
import { combatAchievementHandler } from "@/test-utils/combat-achievement-handlers";
import { tavernDiaryDiscordRoles } from "@/config/discord-roles";
import { calculatePlayerRank } from "../utils/calculators/calculate-player-rank";
import { isRankUp } from "../utils/is-rank-up";
import { buildVerifiedRankInput } from "./build-verified-rank-input";
import { TempleGroupData } from "./data-sources/fetch-temple-group-data";
import {
  AutoRankRow,
  ClanListMember,
  GuildMember,
  MatchedAccount,
  resolveAutoRankRows,
  RuneProfileTimeLimitError,
} from "./auto-rank-report";
import { SkipReason } from "./auto-rank-row";
import { normaliseRsn } from "./normalise-rsn";
import type { RuneProfileProfile } from "../data-sources/fetch-player-details/fetch-runeprofile-profile";
import { playerProgressFromWikiSync } from "../data-sources/fetch-player-details/player-progress";

const wikiSyncData = WikiSyncResponse.parse(midGamePlayerFixture);

const temple: TempleGroupData = {
  members: GroupMemberInfoResponse.parse(groupMemberInfoFixture).data.memberlist,
  collectionLog: GroupCollectionLogResponse.parse(groupCollectionLogFixture).data,
  itemNames: collectionLogItemNamesFixture.items,
};

const notableItems: [string, ItemCategory][] = [
  [
    "Zulrah",
    {
      items: [
        { image: "", name: "Toxic blowpipe", points: 500 },
        { image: "", name: "Serpentine visage", points: 300 },
        { image: "", name: "Magic fang", points: 300 },
      ],
    },
  ],
];

function account(name: string, overrides: Partial<MatchedAccount> = {}): MatchedAccount {
  return {
    name,
    rank: "Dragon",
    id: `account-${normaliseRsn(name)}`,
    discordId: `discord-${normaliseRsn(name)}`,
    discordName: `User ${name}`,
    draftRankStructure: null,
    previouslyEligibleItems: new Set(),
    ...overrides,
  };
}

const linkedAccounts = [account("Iron Tyson"), account("Uim Fixture"), account("Lvl Three")];

function clanMember(rsn: string, overrides: Partial<ClanListMember> = {}): ClanListMember {
  return { rsn, rank: "Rune", joinDate: new Date("2022-06-01"), ...overrides };
}

const clanMembers = [
  clanMember("Iron Tyson"),
  clanMember("Uim Fixture"),
  clanMember("Lvl Three"),
  clanMember("No Clog"),
];

function guildMember(id: string, overrides: Partial<GuildMember> = {}): GuildMember {
  return { id, nick: null, roles: new Set(), ...overrides };
}

function guildFor(accounts: MatchedAccount[]) {
  return accounts.map(({ discordId }) => guildMember(discordId));
}

function resolve(overrides: Partial<Parameters<typeof resolveAutoRankRows>[0]> = {}) {
  const accounts = overrides.accounts ?? linkedAccounts;

  return resolveAutoRankRows({
    temple,
    accounts,
    clanMembers,
    guildMembers: guildFor(accounts),
    fetchWikiSync: () => Promise.resolve(wikiSyncData),
    fetchRuneProfile: () => Promise.resolve(null),
    notableItems,
    knownCombatAchievementIds: new Set(wikiSyncData.combat_achievements),
    ...overrides,
  });
}

/** A RuneProfile result carrying the same achievements as the WikiSync fixture */
function runeProfileFor(wikiSync: typeof wikiSyncData): RuneProfileProfile {
  return {
    collectionLog: {
      total_collections_finished: 10,
      items: [{ name: "Tanzanite fang", count: 1 }],
    },
    achievements: { ...playerProgressFromWikiSync(wikiSync), musicTracks: null },
  };
}

function findRow(rows: AutoRankRow[], rsn: string) {
  const row = rows.find((candidate) => normaliseRsn(candidate.rsn) === normaliseRsn(rsn));

  if (!row) {
    throw new Error(`No row for ${rsn}`);
  }

  return row;
}

function expectSkipped(row: AutoRankRow, reason: SkipReason) {
  expect(row.skipReason).toBe(reason);
  expect(row.calculatedRank).toBeUndefined();
  expect(row.totalPoints).toBeUndefined();
  expect(row.isRankUp).toBeUndefined();
}

describe("resolveAutoRankRows", () => {
  beforeEach(() => {
    server.use(combatAchievementHandler(wikiSyncData.combat_achievements));
  });

  it("returns one row per Temple group member", async () => {
    const rows = await resolve();

    expect(rows.map(({ rsn }) => normaliseRsn(rsn)).sort()).toEqual([
      "iron tyson",
      "lvl three",
      "no clog",
      "uim fixture",
    ]);
  });

  it("reports progress for every member, including skipped ones", async () => {
    const onProgress = jest.fn();

    const rows = await resolve({ onProgress });

    expect(onProgress).toHaveBeenCalledTimes(rows.length + 1);
    expect(onProgress.mock.calls[0]).toEqual([0, rows.length]);
    expect(onProgress.mock.calls.at(-1)).toEqual([rows.length, rows.length]);
  });

  it("uses Temple's capitalised name when available", async () => {
    const rows = await resolve();

    expect(rows.map(({ rsn }) => rsn)).toContain("IRON Tyson");
    expect(rows.map(({ rsn }) => rsn)).toContain("Uim Fixture");
  });

  it("skips members missing from the group collection log", async () => {
    const accounts = [...linkedAccounts, account("No Clog")];

    expectSkipped(findRow(await resolve({ accounts }), "No Clog"), "Missing collection log");
  });

  it("falls back to RuneProfile for members missing from the group collection log", async () => {
    const accounts = [...linkedAccounts, account("No Clog")];
    const fetchRuneProfile = jest.fn(
      (_rsn: string, _options: { includeCombatAchievements: boolean }) =>
        Promise.resolve(runeProfileFor(wikiSyncData)),
    );

    const row = findRow(await resolve({ accounts, fetchRuneProfile }), "No Clog");

    // WikiSync has data, so the combat achievement tasks aren't requested
    expect(fetchRuneProfile.mock.calls).toEqual([
      ["No Clog", { includeCombatAchievements: false }],
    ]);
    expect(row.skipReason).toBeUndefined();
    expect(row.verified).toMatchObject({
      collectionLogSource: "RuneProfile",
      achievementDataSource: "WikiSync",
    });
  });

  it("skips, rather than reporting no collection log, when RuneProfile is unavailable", async () => {
    const accounts = [...linkedAccounts, account("No Clog")];

    expectSkipped(
      findRow(
        await resolve({
          accounts,
          fetchRuneProfile: () => Promise.reject(new Error("429")),
        }),
        "No Clog",
      ),
      "RuneProfile unavailable",
    );
  });

  it("keeps the current rank on members missing from the group collection log", async () => {
    const accounts = [...linkedAccounts, account("No Clog")];
    const row = findRow(
      await resolve({
        accounts,
        clanMembers: [...clanMembers, clanMember("No Clog", { rank: "Gold" })],
      }),
      "No Clog",
    );

    expect(row.currentRank).toBe("Gold");
  });

  it("ranks members with no linked account, without Discord roles", async () => {
    const row = findRow(await resolve({ accounts: [] }), "Iron Tyson");

    expect(row.skipReason).toBeUndefined();
    expect(row.calculatedRank).toBeDefined();
    expect(row.discordId).toBeUndefined();
    expect(row.currentRank).toBe("Rune");
    expect(row.hasDiscordRoles).toBe(false);
  });

  it("fetches WikiSync for unlinked members using their clan RSN", async () => {
    const fetchWikiSync = jest.fn((_rsn: string) => Promise.resolve(wikiSyncData));

    await resolve({
      accounts: [],
      clanMembers: [clanMember("iron_tyson")],
      fetchWikiSync,
    });

    expect(fetchWikiSync).toHaveBeenCalledWith("iron_tyson");
  });

  it("skips members claimed by more than one account", async () => {
    const accounts = [account("Iron Tyson"), account("IRON TYSON", { discordId: "someone-else" })];

    expectSkipped(findRow(await resolve({ accounts }), "Iron Tyson"), "Ambiguous");
  });

  it("keeps the clan export rank on ambiguous members", async () => {
    const accounts = [account("Iron Tyson"), account("IRON TYSON", { discordId: "someone-else" })];
    const row = findRow(await resolve({ accounts }), "Iron Tyson");

    expect(row.currentRank).toBe("Rune");
  });

  it("skips members whose draft uses a non-standard structure", async () => {
    const accounts = [account("Iron Tyson", { draftRankStructure: "Legacy" })];

    expectSkipped(findRow(await resolve({ accounts }), "Iron Tyson"), "Non-standard structure");
  });

  it("skips members with a staff or non-standard rank", async () => {
    const rows = await resolve({
      clanMembers: [clanMember("Iron Tyson", { rank: "Moderator" })],
    });

    expectSkipped(findRow(rows, "Iron Tyson"), "Staff / non-standard rank");
  });

  it("takes the current rank from the clan export over the account", async () => {
    const rows = await resolve({
      accounts: [account("Iron Tyson", { rank: "Deputy Owner" })],
      clanMembers: [clanMember("Iron Tyson", { rank: "Helper" })],
    });

    expect(findRow(rows, "Iron Tyson").currentRank).toBe("Helper");
  });

  it("skips members who have left the clan, keeping the account's rank for reference", async () => {
    const rows = await resolve({
      accounts: [account("Iron Tyson", { rank: "Gold" })],
      clanMembers: [],
    });
    const row = findRow(rows, "Iron Tyson");

    expectSkipped(row, "Not in clan");
    expect(row.currentRank).toBe("Gold");
  });

  it("skips unlinked members who have left the clan", async () => {
    const rows = await resolve({ accounts: [], clanMembers: [] });

    expectSkipped(findRow(rows, "Iron Tyson"), "Not in clan");
  });

  it("does not look anything up for members who have left the clan", async () => {
    const fetchWikiSync = jest.fn((_rsn: string) => Promise.resolve(wikiSyncData));
    const fetchRuneProfile = jest.fn(() => Promise.resolve(null));

    await resolve({ clanMembers: [], fetchWikiSync, fetchRuneProfile });

    expect(fetchWikiSync).not.toHaveBeenCalled();
    expect(fetchRuneProfile).not.toHaveBeenCalled();
  });

  it("takes the join date from the clan export", async () => {
    const early = findRow(
      await resolve({
        clanMembers: [clanMember("Iron Tyson", { joinDate: new Date("2019-01-01") })],
      }),
      "Iron Tyson",
    );
    const late = findRow(
      await resolve({
        clanMembers: [clanMember("Iron Tyson", { joinDate: new Date("2026-12-01") })],
      }),
      "Iron Tyson",
    );

    expect(early.totalPoints).not.toBe(late.totalPoints);
  });

  it("scores previously eligible items for linked accounts", async () => {
    const incompleteQuests = {
      ...wikiSyncData,
      quests: Object.fromEntries(Object.keys(wikiSyncData.quests).map((quest) => [quest, 0])),
    };
    const questCapeItems: [string, ItemCategory][] = [
      ...notableItems,
      ["Miscellaneous", { items: [{ image: "", name: "Quest cape", points: 400 }] }],
    ];
    const resolveWith = (previouslyEligibleItems: Set<string>) =>
      resolve({
        accounts: [account("Iron Tyson", { previouslyEligibleItems })],
        fetchWikiSync: () => Promise.resolve(incompleteQuests),
        notableItems: questCapeItems,
      });

    const without = findRow(await resolveWith(new Set()), "Iron Tyson");
    const withPrevious = findRow(await resolveWith(new Set(["quest cape"])), "Iron Tyson");

    expect(withPrevious.totalPoints).toBeGreaterThan(without.totalPoints ?? Infinity);
  });

  it("matches unlinked members to Discord by their exact nickname", async () => {
    const combatRoles = new Set([...tavernDiaryDiscordRoles.Combat.values()]);
    const row = findRow(
      await resolve({
        accounts: [],
        guildMembers: [guildMember("tyson-id", { nick: "Iron Tyson", roles: combatRoles })],
      }),
      "Iron Tyson",
    );
    const unmatched = findRow(await resolve({ accounts: [], guildMembers: [] }), "Iron Tyson");

    expect(row).toMatchObject({
      discordId: "tyson-id",
      discordName: "Iron Tyson",
      discordMatchedBy: "Nickname",
      hasDiscordRoles: true,
    });
    expect(row.totalPoints).toBeGreaterThan(unmatched.totalPoints ?? Infinity);
  });

  it("treats OSRS-equivalent spellings of a nickname as exact", async () => {
    const row = findRow(
      await resolve({
        accounts: [],
        guildMembers: [guildMember("tyson-id", { nick: "iron_tyson" })],
      }),
      "Iron Tyson",
    );

    expect(row.discordId).toBe("tyson-id");
  });

  it.each(["Iron Tyson (Tyson)", "Iron Tyson(main)", "iron tyson (he/him) "])(
    "matches a nickname with an aside, %j",
    async (nick) => {
      const row = findRow(
        await resolve({ accounts: [], guildMembers: [guildMember("tyson-id", { nick })] }),
        "Iron Tyson",
      );

      expect(row).toMatchObject({ discordId: "tyson-id", discordMatchedBy: "Nickname" });
    },
  );

  it.each([
    ["an aside before the RSN", [guildMember("a", { nick: "(Tyson) Iron Tyson" })]],
    ["a partial nickname", [guildMember("a", { nick: "Iron Tyson | Main" })]],
    [
      "a nickname shared by two members",
      [guildMember("a", { nick: "Iron Tyson" }), guildMember("b", { nick: "Iron Tyson" })],
    ],
  ])("doesn't match %s", async (_, guildMembers) => {
    const row = findRow(await resolve({ accounts: [], guildMembers }), "Iron Tyson");

    expect(row.discordId).toBeUndefined();
    expect(row.hasDiscordRoles).toBe(false);
  });

  it("uses the linked account's Discord user over a nickname match", async () => {
    const row = findRow(
      await resolve({
        accounts: [account("Iron Tyson", { discordId: "owner" })],
        guildMembers: [guildMember("owner"), guildMember("impostor", { nick: "Iron Tyson" })],
      }),
      "Iron Tyson",
    );

    expect(row).toMatchObject({ discordId: "owner", discordMatchedBy: "Account" });
  });

  it("skips a linked account whose Discord user left the server", async () => {
    const row = findRow(await resolve({ guildMembers: [] }), "Iron Tyson");

    expectSkipped(row, "Not in Discord");
    expect(row).toMatchObject({
      discordId: "discord-iron tyson",
      discordName: "User Iron Tyson",
      discordMatchedBy: "Account",
      accountId: "account-iron tyson",
    });
  });

  it("sets accountId and verified input on calculated linked rows", async () => {
    const row = findRow(await resolve(), "Iron Tyson");

    expect(row.accountId).toBe("account-iron tyson");
    expect(row.verified?.isTempleCollectionLogOutdated).toBe(false);
    expect(row.verified?.input).toMatchObject({ rankStructure: "Standard" });
  });

  it("leaves accountId unset on nickname matched rows", async () => {
    const row = findRow(
      await resolve({
        accounts: [],
        guildMembers: [guildMember("tyson-id", { nick: "Iron Tyson" })],
      }),
      "Iron Tyson",
    );

    expect(row.accountId).toBeUndefined();
    expect(row.verified).toBeDefined();
  });

  it("applies the diary bonus from Discord roles", async () => {
    const combatRoles = new Set([...tavernDiaryDiscordRoles.Combat.values()]);
    const withRoles = findRow(
      await resolve({ guildMembers: [guildMember("discord-iron tyson", { roles: combatRoles })] }),
      "Iron Tyson",
    );
    const withoutRoles = findRow(await resolve(), "Iron Tyson");

    expect(withRoles.hasDiscordRoles).toBe(true);
    expect(withoutRoles.hasDiscordRoles).toBe(true);
    expect(withRoles.totalPoints).toBeGreaterThan(withoutRoles.totalPoints ?? Infinity);
  });

  it("skips members without WikiSync data", async () => {
    const rows = await resolve({ fetchWikiSync: () => Promise.resolve(null) });

    expectSkipped(findRow(rows, "Iron Tyson"), "Missing WikiSync");
  });

  it("skips members whose Temple stats can't be used", async () => {
    expectSkipped(findRow(await resolve(), "Lvl Three"), "Missing Temple stats");
  });

  it("skips collection log members absent from the group member info", async () => {
    const { "Uim Fixture": _, ...members } = temple.members;

    const rows = await resolve({ temple: { ...temple, members } });

    expectSkipped(findRow(rows, "Uim Fixture"), "Missing Temple stats");
  });

  it("matches accounts regardless of case", async () => {
    const accounts = [account("IRON TYSON"), account("uim fixture")];
    const rows = await resolve({ accounts });

    expect(findRow(rows, "Iron Tyson")).toMatchObject({
      discordId: "discord-iron tyson",
      discordMatchedBy: "Account",
    });
    expect(findRow(rows, "Uim Fixture").discordMatchedBy).toBe("Account");
  });

  it.each(["iron_tyson", "Iron-Tyson", "IronTyson"])(
    "doesn't match an account named %s, which is a different RSN",
    async (name) => {
      const row = findRow(await resolve({ accounts: [account(name)] }), "Iron Tyson");

      expect(row.accountId).toBeUndefined();
      expect(row.discordMatchedBy).not.toBe("Account");
    },
  );

  it("matches accounts to the clan export's name", async () => {
    const rows = await resolve({
      accounts: [account("iron_tyson")],
      clanMembers: [clanMember("iron_tyson")],
    });

    expect(findRow(rows, "Iron Tyson").discordMatchedBy).toBe("Account");
  });

  it("treats no draft as Standard", async () => {
    const accounts = [account("Iron Tyson", { draftRankStructure: null })];
    const row = findRow(await resolve({ accounts }), "Iron Tyson");

    expect(row.skipReason).toBeUndefined();
    expect(row.calculatedRank).toBeDefined();
  });

  it("only fetches WikiSync for members that reach that check", async () => {
    const fetchWikiSync = jest.fn((_rsn: string) => Promise.resolve(wikiSyncData));
    const accounts = [account("Iron Tyson"), account("Lvl Three"), account("No Clog")];

    await resolve({
      accounts,
      clanMembers: [
        clanMember("Iron Tyson"),
        clanMember("Uim Fixture", { rank: "Deputy Owner" }),
        clanMember("Lvl Three"),
        clanMember("No Clog"),
      ],
      fetchWikiSync,
    });

    // No Clog is checked too, as the RuneProfile fallback comes after WikiSync
    expect(fetchWikiSync.mock.calls.map(([rsn]) => rsn).sort()).toEqual([
      "Iron Tyson",
      "Lvl Three",
      "No Clog",
    ]);
  });

  it("skips with its own reason once the RuneProfile time limit is reached", async () => {
    const accounts = [...linkedAccounts, account("No Clog")];
    const row = findRow(
      await resolve({
        accounts,
        fetchRuneProfile: () => Promise.reject(new RuneProfileTimeLimitError()),
      }),
      "No Clog",
    );

    expectSkipped(row, "RuneProfile time limit");
  });

  it("does not look up RuneProfile when Temple and WikiSync both have data", async () => {
    const fetchRuneProfile = jest.fn(
      (_rsn: string, _options: { includeCombatAchievements: boolean }) => Promise.resolve(null),
    );

    await resolve({ fetchRuneProfile });

    // Only No Clog, who isn't in the Temple group collection log
    expect(fetchRuneProfile.mock.calls).toEqual([
      ["No Clog", { includeCombatAchievements: false }],
    ]);
  });

  it("falls back to RuneProfile achievement data when WikiSync has none", async () => {
    const fetchRuneProfile = jest.fn(
      (_rsn: string, _options: { includeCombatAchievements: boolean }) =>
        Promise.resolve(runeProfileFor(wikiSyncData)),
    );

    const viaRuneProfile = findRow(
      await resolve({ fetchWikiSync: () => Promise.resolve(null), fetchRuneProfile }),
      "Iron Tyson",
    );
    const viaWikiSync = findRow(await resolve(), "Iron Tyson");

    expect(fetchRuneProfile).toHaveBeenCalledWith("Iron Tyson", {
      includeCombatAchievements: true,
    });
    expect(viaRuneProfile.verified).toMatchObject({
      collectionLogSource: "TempleOSRS",
      achievementDataSource: "RuneProfile",
    });
    // The fixture has no music cape, so both sources rank the member the same
    expect(viaRuneProfile.totalPoints).toBe(viaWikiSync.totalPoints);
  });

  it("skips as missing WikiSync when RuneProfile has no data either", async () => {
    const row = findRow(
      await resolve({ fetchWikiSync: () => Promise.resolve(null) }),
      "Iron Tyson",
    );

    expectSkipped(row, "Missing WikiSync");
  });

  it("checks RuneProfile combat achievements for IDs the wiki doesn't know", async () => {
    const row = findRow(
      await resolve({
        fetchWikiSync: () => Promise.resolve(null),
        fetchRuneProfile: () =>
          Promise.resolve(runeProfileFor({ ...wikiSyncData, combat_achievements: [999_999] })),
      }),
      "Iron Tyson",
    );

    expectSkipped(row, "Error");
  });

  it("fetches WikiSync using the account's RSN", async () => {
    const fetchWikiSync = jest.fn((_rsn: string) => Promise.resolve(wikiSyncData));

    await resolve({ accounts: [account("iron TYSON")], fetchWikiSync });

    expect(fetchWikiSync).toHaveBeenCalledWith("iron TYSON");
  });

  it("marks only the failing member as Error", async () => {
    const rows = await resolve({
      fetchWikiSync: (rsn) =>
        rsn === "Iron Tyson"
          ? Promise.reject(new Error("WikiSync is down"))
          : Promise.resolve(wikiSyncData),
    });

    expectSkipped(findRow(rows, "Iron Tyson"), "Error");
    expect(findRow(rows, "Uim Fixture").calculatedRank).toBeDefined();
  });

  it("calculates rank and isRankUp for an eligible member", async () => {
    const tyson = account("Iron Tyson", { discordId: "tyson", discordName: "Tyson" });
    const joinDate = new Date("2021-05-26");
    const rows = await resolve({
      accounts: [tyson],
      clanMembers: [clanMember("Iron Tyson", { rank: "Helper", joinDate })],
    });
    const row = findRow(rows, "Iron Tyson");

    const verified = await buildVerifiedRankInput({
      memberInfo: temple.members["Iron Tyson"],
      collectionLogMember: temple.collectionLog.members[0],
      collectionLogTotal: temple.collectionLog.total_collections_available,
      itemNames: temple.itemNames,
      wikiSyncData,
      joinDate,
      discordRoles: new Set(),
      previouslyEligibleItems: new Set(),
    });

    if (!verified.success) {
      throw new Error("Expected verified input");
    }

    const expected = calculatePlayerRank(verified.input, notableItems);

    expect(row).toEqual({
      rsn: "IRON Tyson",
      discordId: "tyson",
      discordName: "Tyson",
      currentRank: "Helper",
      calculatedRank: expected.rank,
      totalPoints: expected.totalPoints,
      isRankUp: isRankUp("Helper", expected.rank),
      hasDiscordRoles: true,
      discordMatchedBy: "Account",
      accountId: "account-iron tyson",
      verified: {
        input: verified.input,
        isTempleCollectionLogOutdated: false,
        collectionLogSource: "TempleOSRS",
        achievementDataSource: "WikiSync",
      },
    });
  });

  it("marks a member as Error when WikiSync has a combat achievement the wiki doesn't know", async () => {
    const knownCombatAchievementIds = new Set(wikiSyncData.combat_achievements.slice(1));
    const rows = await resolve({ knownCombatAchievementIds });

    expectSkipped(findRow(rows, "Iron Tyson"), "Error");
    expectSkipped(findRow(rows, "Uim Fixture"), "Error");
  });

  it("rejects when notable item points can't be calculated, as every rank threshold would be wrong", async () => {
    const brokenItems = [
      ["Zulrah", { items: [{ image: "", name: "Toxic blowpipe", hasPointsError: true }] }],
    ] as unknown as [string, ItemCategory][];

    await expect(resolve({ notableItems: brokenItems })).rejects.toThrow("Toxic blowpipe");
  });
});
