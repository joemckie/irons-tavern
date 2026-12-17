# Background Auto-Ranking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A cron-triggered endpoint that creates a rank application for every linked member who is due a rank-up, going through the same flow as an application the member submitted themselves.

**Architecture:** Delivered as three stacked PRs: a server-side rank check, then permanent item eligibility, then the job. A fourth one-line PR enables the cron. One shared server-only `createRankApplication` posts the Discord embed and thread, saves the submission and auto-approves. Both the manual server action and the new `/api/submit-auto-ranks` route use it. The route builds the existing bulk auto-rank report once, filters it with the pure function `selectAutoRankApplications`, and creates applications one after another under a database lock row.

**Tech Stack:** Next.js 16 route handlers and server actions, MikroORM 7 (Postgres), Zod 4, discord-api-types and `@discordjs/rest`, `@sentry/nextjs`, Jest with MSW.

**Spec:** `docs/superpowers/specs/2026-12-17-background-auto-ranking-design.md`

## Global Constraints

- All paths below are relative to `apps/web` unless they start with `docs/`. Run commands from `apps/web`.
- Tests: `yarn jest <path>`. Types: `yarn check-types`. From the repo root: `yarn lint`, `yarn format:check` and `yarn knip`. Knip runs in strict mode, so don't add an export without a consumer.
- **Known failing baseline:** `app/rank-calculator/[player]/submit-rank-calculator.spec.ts` already fails on `main` (`connection` called outside a request scope, no draft seeded). Task 2 replaces it. Don't treat it as a regression before then.
- The repo has no tests backed by the database. Unit tests mock the `EntityManager`, `@/database/db` and other modules with `jest.mock`, and mock Discord HTTP with MSW (`server.use(...)` from `@/mocks/server`). The Discord base URL is `clientConstants.discord.baseUrl`.
- Spec values:
  - per-run limit `25`
  - cron schedule `0 6 * * *`
  - monitor slug `submit-auto-ranks`
  - lock TTL `360` seconds
  - `maxDuration = 300`
  - query params `dry_run=true` and `max=<positive int>`
  - auth header `Authorization: Bearer ${CRON_SECRET}`
- `CRON_SECRET` is **optional** in `serverConstants`, so a missing value can't break the app. The route fails closed: no configured secret means every request gets 401.
- Before merging PR 3, set `CRON_SECRET` in Vercel (Production and Preview).
- Before merging PR 4, run `GET /api/submit-auto-ranks?dry_run=true` with the bearer token against production and check the output.

## Review Focus

1. **`CRON_SECRET` unset in an environment.** Every request must get 401, never be accepted as `Bearer undefined`. Test in Task 11.
2. **The bulk report throws** (for example Temple or the Discord member list is down). The route must return 500, create nothing, and let the monitor record an error. Test in Task 11.
3. **Auto-approval throws after the submission is saved** (for example, a Discord role can't be assigned). The application is still reported as created, with `autoApproved: false`. It stays Pending, so the next run skips the account. Test in Task 1.
4. **A past submission's data can't be recalculated** because it's old or malformed. That account must be skipped as "History unavailable", not re-applied for. Test in Task 9.
5. **Client and server rank calculations drift apart.** The server-side check would then reject genuine manual applications. A parity test against the client's expected values guards this. Test in Task 2.

---

## Task 0: Branches

- [ ] **Step 1: Create the stacked branches**

```bash
git switch main && git pull
git switch -c fix/server-side-rank-check            # PR 1
# PR 2 and PR 3 branches are created when their sections start (see Tasks 3 and 6)
```

`feat/add-background-autoranking` is currently identical to `main`, and becomes PR 3 in Task 6. Commit the spec and this plan as the first commit on `fix/server-side-rank-check`:

```bash
git add ../../docs/superpowers && git commit -m "docs: add background auto-ranking design and plan"
```

---

# PR 1: rank checked on the server (`fix/server-side-rank-check`)

### Task 1: `createRankApplication`

**Files:**

- Create: `app/rank-calculator/data-sources/fetch-notable-items.ts`
- Create: `app/rank-calculator/utils/create-rank-application.ts`
- Test: `app/rank-calculator/utils/create-rank-application.spec.ts`
- Modify: `app/rank-calculator/auto-ranks/build-auto-rank-report.ts` and `app/api/check-auto-rank/route.ts` (use `fetchNotableItems`)

**Interfaces:**

- Produces:

```ts
// fetch-notable-items.ts: extracted from build-auto-rank-report.ts
export async function fetchNotableItems(): Promise<[string, ItemCategory][]>;

// create-rank-application.ts ("server-only")
export interface ThirdPartyDataFlags {
  hasTemplePlayerStats: boolean;
  hasTempleCollectionLog: boolean;
  hasWikiSyncData: boolean;
  isTempleCollectionLogOutdated: boolean;
}

export interface CreateRankApplicationInput {
  em: EntityManager;
  osrsAccount: OSRSAccount;
  submitterId: string; // Discord ID, saved as metadata.submittedBy
  data: RankSubmissionData; // from database/entities/rank-submission.entity
  diff: RankSubmissionDiff; // type from app/schemas/rank-calculator
  thirdPartyData: ThirdPartyDataFlags;
  notableItems: [string, ItemCategory][];
  expectedRank?: Rank; // when given and different from the calculated rank, throw
}

export interface CreateRankApplicationResult {
  success: boolean; // false when the DB flush failed (Discord message deleted)
  submissionId: UUID;
  rank: Rank;
  totalPoints: number;
  autoApproved: boolean;
}

export async function createRankApplication(
  input: CreateRankApplicationInput,
): Promise<CreateRankApplicationResult>;
```

The body is moved from `publishRankSubmissionAction`, starting at `const { channelId } = …` and ending at the auto-approval `try/catch`. Two things change:

- `rank` and `totalPoints` come from `calculatePlayerRank(data, notableItems)`.
- When `expectedRank` doesn't match, it throws `new ActionError("Your rank has changed since this page was loaded. Please refresh the page and try again.")` **before any Discord request**, and reports the mismatch to Sentry with `Sentry.captureMessage` (level `"warning"`) so any drift shows up.

Auto-approval is available when `data.rankStructure === "Standard"`, all of `hasTempleCollectionLog`, `hasWikiSyncData` and `hasTemplePlayerStats` are true, and `diff` has no non-empty values (keep the existing lodash `isEmpty`/`pickBy` check). If `approveSubmission` throws, capture the error and return `autoApproved: false`.

- [ ] **Step 1: Write the failing tests**

Mock `@/app/rank-calculator/view/[submissionId]/utils/approve-submission` with `jest.mock`. Pass `em = { create: jest.fn(), flush: jest.fn() }`. Build `data` from `earlyGamePlayer` (`@/mocks/misc/form-data`) with `playerName: "Zezima"` and `proofLink: null`, and pass `notableItems: []`. Get the expected rank and points in the test from `calculatePlayerRank(data, [])`. Register MSW handlers for `Routes.channelMessages("discord-channel-id")`, `Routes.threads("discord-channel-id", <message id>)`, `Routes.threadMembers(<message id>, "user-id")` and `Routes.channelMessage("discord-channel-id", <message id>)` (DELETE).

```ts
it("rejects a mismatched expected rank without contacting Discord", async () => {
  // expectedRank: any StandardRank other than the calculated one; channelMessages handler is a jest.fn
  await expect(createRankApplication({ ...input, expectedRank: other })).rejects.toThrow(ActionError);
  expect(postMessage).not.toHaveBeenCalled();
});
it("posts the server-calculated total points in the embed", …);      // embeds[0].fields "Total points" === formatNumber(totalPoints)
it("auto-approves a fully verified Standard application", …);        // approveSubmission called with { rank, submissionId, isAutomatic: true }; result.autoApproved === true
it("does not auto-approve when the diff has a discrepancy", …);      // diff.acquiredItems = [normaliseEntityName("Quest cape")] → approveSubmission not called
it("does not auto-approve a non-Standard structure", …);             // data.rankStructure = "Legacy"
it("reports created but not auto-approved when approval throws", …); // approveSubmission rejects → { success: true, autoApproved: false }
it("deletes the Discord message when the save fails", …);            // em.flush rejects → DELETE handler called, { success: false }
```

- [ ] **Step 2: Run the tests and check that they fail**

Run: `yarn jest app/rank-calculator/utils/create-rank-application.spec.ts`
Expected: FAIL, because the module doesn't exist yet.

- [ ] **Step 3: Implement `fetchNotableItems` and `createRankApplication`, and switch both existing callers to `fetchNotableItems`**

- [ ] **Step 4: Run the tests and check that they pass**

Run: `yarn jest app/rank-calculator/utils/create-rank-application.spec.ts app/rank-calculator/auto-ranks`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A app/rank-calculator app/api/check-auto-rank
git commit -m "refactor: extract createRankApplication with server-calculated rank"
```

### Task 2: The action uses `createRankApplication`, and the rank parity test

**Files:**

- Modify: `app/rank-calculator/[player]/actions/publish-rank-submission-action.ts`
- Modify: `app/rank-calculator/components/cards/rank-progress-card.tsx:122` and `app/rank-calculator/components/rank-calculator-navigation-actions.tsx:77` (stop sending `totalPoints`)
- Replace: `app/rank-calculator/[player]/submit-rank-calculator.spec.ts`
- Modify: `app/rank-calculator/utils/calculators/calculate-player-rank.spec.ts`

**Interfaces:**

- Consumes: `createRankApplication` and `fetchNotableItems` from Task 1.
- Produces: `publishRankSubmissionAction` with `inputSchema(z.object({ rank: Rank }))`. The bound arguments are unchanged: `[currentRank, playerName]`.

The action keeps:

- the "You already have this rank!" check;
- the draft lookup;
- `fetchPlayerDetails(em, playerName, userId, false)`;
- the "in-game collection log has been updated" check;
- the inline diff building, which moves out in Task 4.

It then calls `createRankApplication({ …, expectedRank: rank, notableItems: await fetchNotableItems() })` and returns `{ success: result.success }`.

- [ ] **Step 1: Write the failing tests**

Action spec: mock `next/server`'s `connection` (spread `jest.requireActual` and override it). Mock `@/database/db`: `initORM` resolves `{ em }` with `em.findOne` returning a draft fixture, and `withRequestContext` calls its callback. Also mock `fetchPlayerDetails`, `fetchNotableItems` and `createRankApplication`, and spy on `auth` as the current spec does.

```ts
it("passes the requested rank to createRankApplication as expectedRank", …); // called with expect.objectContaining({ expectedRank: "Striker", submitterId: mockUUID })
it("rejects a rank the account already has", …);                             // bound currentRank "Striker", input rank "Striker" → serverError "You already have this rank!"
it("rejects when there is no saved draft", …);                                // em.findOne → null → serverError "No saved data!"
it("rejects when the in-game collection log total has grown", …);            // draft collectionLogTotal < details collectionLogTotal
```

Parity test, added to `calculate-player-rank.spec.ts`: use `generateScaledPlayerTests(formDataMocks, rankExpectedValues, …)` (as in `rank-progress-card.spec.tsx`) and assert `calculatePlayerRank(formData, items)` returns `{ rank: expected.rank, totalPoints: expected.pointsAwarded }`. `items` must be the item list that `MockFormProvider` supplies to the client calculator.

- [ ] **Step 2: Run the tests and check that they fail**

Run: `yarn jest 'app/rank-calculator/\[player\]' app/rank-calculator/utils/calculators/calculate-player-rank.spec.ts`
Expected: the action tests FAIL because `expectedRank` isn't passed yet. The parity tests should PASS already. If they fail, stop and report the mismatch: it means the client and server calculators disagree, and PR 1 would reject genuine applications.

- [ ] **Step 3: Rewrite the action body to call `createRankApplication`, and drop `totalPoints` from the schema and both callers**

- [ ] **Step 4: Run the tests, type check and lint**

Run: `yarn jest app/rank-calculator && yarn check-types && (cd ../.. && yarn lint && yarn knip)`
Expected: all PASS.

- [ ] **Step 5: Commit and open PR 1**

```bash
git commit -am "fix: calculate the applied-for rank on the server"
```

---

# PR 2: permanent item eligibility (`feat/permanent-item-eligibility`, from PR 1)

### Task 3: Finding previously eligible items

- [ ] **Step 0:** `git switch -c feat/permanent-item-eligibility`

**Files:**

- Create: `app/rank-calculator/config/permanently-eligible-items.ts`
- Create: `app/rank-calculator/utils/get-previously-eligible-items.ts`
- Test: `app/rank-calculator/utils/get-previously-eligible-items.spec.ts`

**Interfaces:**

- Produces:

```ts
export const permanentlyEligibleItems: ReadonlySet<string>; // normaliseEntityName("Quest cape"), normaliseEntityName("Music cape")

export function getPreviouslyEligibleItems(
  submissions: Pick<RankSubmission, "data" | "metadata">[],
): Set<string>; // items in permanentlyEligibleItems that are truthy in data.acquiredItems of any submission with metadata.status === "Approved"
```

- [ ] **Step 1: Write the failing tests**

```ts
it("returns the Quest cape from an approved submission", …);           // → new Set(["quest cape"])
it("returns the Music cape from an approved submission", …);
it("ignores pending and rejected submissions", …);                      // → empty set
it("ignores items that are not permanently eligible", …);              // "fire cape" approved → empty set
it("ignores items saved as false", …);
```

- [ ] **Step 2: Run** `yarn jest app/rank-calculator/utils/get-previously-eligible-items.spec.ts` → FAIL
- [ ] **Step 3: Implement both files**
- [ ] **Step 4: Run** the same command → PASS
- [ ] **Step 5: Commit**: `git commit -m "feat: find previously eligible permanent items"` (after `git add` of the three files)

### Task 4: The comparison respects previous eligibility and checks the Music cape

**Files:**

- Create: `app/rank-calculator/utils/build-submission-diff.ts`
- Test: `app/rank-calculator/utils/build-submission-diff.spec.ts`
- Modify: `app/rank-calculator/[player]/actions/publish-rank-submission-action.ts`

**Interfaces:**

- Consumes: `getPreviouslyEligibleItems` and `permanentlyEligibleItems` (Task 3).
- Produces:

```ts
export function buildSubmissionDiff(input: {
  savedData: RankSubmissionData;
  playerDetails: PlayerDetailsResponse; // fetch-player-details.ts, fetched with mergeSavedData = false
  previouslyEligibleItems: Set<string>;
}): RankSubmissionDiff;
```

Move the inline `submissionDiff` logic over unchanged, then add two rules:

- Leave every key in `previouslyEligibleItems` out of `acquiredItems`.
- Add the Music cape key when `hasWikiSyncData`, `savedData.acquiredItems[musicCape]` is truthy, `!playerDetails.acquiredItems[musicCape]`, and the key isn't in `previouslyEligibleItems`.

In the action, load `em.find(RankSubmission, { osrsAccount })` and pass `getPreviouslyEligibleItems(...)` to `buildSubmissionDiff`.

- [ ] **Step 1: Write the failing tests**

```ts
it("flags a first-time Quest cape claim WikiSync doesn't support", …);  // diff.acquiredItems contains "quest cape"
it("does not flag a previously eligible Quest cape", …);
it("flags a first-time Music cape claim WikiSync doesn't support", …);
it("does not flag a previously eligible Music cape", …);
it("does not flag the Music cape without WikiSync data", …);
it("still flags other quest items for previously eligible members", …); // a non-permanent quest item stays flagged
```

- [ ] **Step 2: Run** `yarn jest app/rank-calculator/utils/build-submission-diff.spec.ts` → FAIL
- [ ] **Step 3: Implement `buildSubmissionDiff` and switch the action to it**
- [ ] **Step 4: Run** `yarn jest app/rank-calculator` → PASS
- [ ] **Step 5: Commit**: `git commit -m "feat: keep Quest and Music cape eligibility once approved"`

### Task 5: The report and verified input apply previous eligibility

**Files:**

- Modify: `app/rank-calculator/auto-ranks/auto-rank-report.ts` (the `MatchedAccount` type and `resolveAutoRankRows`)
- Modify: `app/rank-calculator/auto-ranks/build-auto-rank-report.ts` (`fetchMatchedAccounts` also populates `rankSubmissions`)
- Modify: `app/rank-calculator/auto-ranks/build-verified-rank-input.ts`
- Test: `app/rank-calculator/auto-ranks/build-verified-rank-input.spec.ts` and `auto-rank-report.spec.ts` (update the `account()` fixture)

**Interfaces:**

- Produces:
  - `MatchedAccount.previouslyEligibleItems: Set<string>`, filled from `getPreviouslyEligibleItems(account.rankSubmissions.getItems())`.
  - `buildVerifiedRankInput` takes a new source, `previouslyEligibleItems: Set<string>`, and merges it into `acquiredItemsMap` (only names in `allCurrentNotableItemNames`).
  - `resolveAutoRankRows` passes `account?.previouslyEligibleItems ?? new Set()`.

- [ ] **Step 1: Write the failing tests**

```ts
// build-verified-rank-input.spec.ts
it("adds previously eligible items WikiSync no longer supports", …); // quests incomplete + Set(["quest cape"]) → input.acquiredItems["quest cape"] === true
// auto-rank-report.spec.ts
it("scores previously eligible items for linked accounts", …);       // same member: totalPoints with the set > totalPoints without it
```

- [ ] **Step 2: Run** `yarn jest app/rank-calculator/auto-ranks` → FAIL
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** `yarn jest app/rank-calculator && yarn check-types && (cd ../.. && yarn lint && yarn knip)` → PASS
- [ ] **Step 5: Commit and open PR 2 (base: `fix/server-side-rank-check`)**: `git commit -m "feat: apply permanent item eligibility to auto-ranks"`

---

# PR 3: background job (`feat/add-background-autoranking`, rebased onto PR 2)

### Task 6: The `source` field, the lock table, the migration, and removing the notifier

- [ ] **Step 0:** `git switch feat/add-background-autoranking && git reset --hard feat/permanent-item-eligibility`. This is safe because the branch has no commits of its own.

**Files:**

- Modify: `app/schemas/rank-calculator.ts`
  - add `export const RankSubmissionSource = z.enum(["User", "Automatic"])` and its type;
  - add `source: RankSubmissionSource` to the Zod `RankSubmissionMetadata`.
- Modify: `database/entities/rank-submission.entity.ts`: add `source: p.enum(() => RankSubmissionSource.enum)` to the embeddable.
- Modify: `database/entities/osrs-account.ts`: remove `lastNotifiedRank`.
- Create: `database/entities/job-lock.entity.ts`: `JobLock` with `name` (text, primary key), `token` (uuid) and `expiresAt` (datetime), table `job_lock`.
- Create: `database/migrations/Migration20261217000000_auto_rank_applications.ts`, then register it and `JobLock` in `mikro-orm.config.ts`.
- Modify: `app/rank-calculator/utils/create-rank-application.ts`
  - add `source: RankSubmissionSource` to the input and save it to `metadata.source`;
  - when `source === "Automatic"`, set the embed `description` to `` `Submitted automatically on behalf of <@${submitterId}>` ``.
- Modify: the publish action, which passes `source: "User"`.
- Delete: `app/api/check-auto-rank/` and `app/api/check-all-auto-ranks/`.

Migration SQL:

- **Up:**
  - `alter table "osrs_account" drop column "last_notified_rank";`
  - `update "rank_submission" set "metadata" = "metadata" || '{"source":"User"}'::jsonb;`
  - `create table "job_lock" ("name" text not null, "token" uuid not null, "expires_at" timestamptz not null, primary key ("name"));`
- **Down** reverses each step: add the column back as `varchar(255) null`, `"metadata" - 'source'`, and drop the table.

- [ ] **Step 1: Write the failing tests** (in `create-rank-application.spec.ts`)

```ts
it("saves the submission source", …);                    // em.create called with metadata containing { source: "Automatic" }
it("marks automatic applications in the embed", …);      // embeds[0].description === "Submitted automatically on behalf of <@user-id>"
it("adds no description to user applications", …);
```

- [ ] **Step 2: Run** `yarn jest app/rank-calculator/utils/create-rank-application.spec.ts` → FAIL
- [ ] **Step 3: Implement the changes above**
- [ ] **Step 4: Apply the migration to the local dev database, then check**

Run: `yarn dev`, load `/rank-calculator` once (`initORM` runs pending migrations), then `docker exec irons-tavern-postgres-1 psql -U postgres irons_tavern -c '\d job_lock' -c "select count(*) from rank_submission where metadata->>'source' is null"`
Expected: the `job_lock` table is listed, and the count is `0`. Then run `yarn jest app && yarn check-types && (cd ../.. && yarn knip)` → PASS.

- [ ] **Step 5: Commit**: `git commit -m "feat: record submission source and replace the auto-rank notifier"`

### Task 7: "Not in Discord", account IDs and verified input on report rows

**Files:**

- Modify: `app/rank-calculator/auto-ranks/auto-rank-row.ts`, `auto-rank-report.ts`, `build-verified-rank-input.ts`, `build-auto-rank-report.ts`, `sort-auto-rank-rows.ts`, `auto-rank-table.tsx` and `page.tsx`
- Test: `auto-rank-report.spec.ts`, `build-verified-rank-input.spec.ts` and `sort-auto-rank-rows.spec.ts`

**Interfaces:**

- Produces:
  - `SkipReason` gains `"Not in Discord"`. Add it to `outcomeOrder` and the outcome mapping in `sort-auto-rank-rows.ts`, and make sure the table renders it.
  - `MatchedAccount.id: string` (the `OSRSAccount.id`).
  - `AutoRankRow.accountId?: string`, set when `discordMatchedBy === "Account"`.
  - `AutoRankRow.verified?: { input: PlayerRankInput; isTempleCollectionLogOutdated: boolean }`, set on calculated rows.
  - The `buildVerifiedRankInput` success result gains `isTempleCollectionLogOutdated` = `collectionLogMember.total_collections_finished < (bosses.Collections ?? 0)`.
  - `buildAutoRankReport(): Promise<AutoRankReport>`, where `interface AutoRankReport { rows: AutoRankRow[]; notableItems: [string, ItemCategory][] }`. The page uses `.rows`.
  - In `resolveAutoRankRows`, a linked account whose `discordId` isn't in `guildMembersById` is skipped as `"Not in Discord"`. Check this straight after the Ambiguous check.

- [ ] **Step 1: Write and update the failing tests**

```ts
it("skips a linked account whose Discord user left the server", …);  // skipReason "Not in Discord"
it("sets accountId and verified input on calculated linked rows", …);
it("flags an outdated Temple collection log", …);                    // total_collections_finished 10, bosses.Collections 12 → true
```

Update the existing tests that expected linked accounts without a guild member to be calculated with `hasDiscordRoles: false` (around lines 155 and 320 of `auto-rank-report.spec.ts`). Those now expect `"Not in Discord"`. Rows matched by nickname or not matched at all keep their current behaviour.

- [ ] **Step 2: Run** `yarn jest app/rank-calculator/auto-ranks` → FAIL
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** the same command plus `yarn check-types` → PASS
- [ ] **Step 5: Commit**: `git commit -m "feat: skip linked members who left Discord and expose verified input"`

### Task 8: `selectAutoRankApplications`

**Files:**

- Create: `app/rank-calculator/auto-ranks/select-auto-rank-applications.ts`
- Test: `app/rank-calculator/auto-ranks/select-auto-rank-applications.spec.ts`

**Interfaces:**

- Consumes: `AutoRankRow` with `accountId` and `verified` (Task 7).
- Produces:

```ts
export interface ApplicationHistory {
  accountRank: Rank | null; // OSRSAccount.rank
  hasPendingSubmission: boolean;
  latestStandardSubmissionRank: Rank | null; // recalculated (Task 9)
}

export type ApplicationSkipReason =
  | "Not linked"
  | "History unavailable"
  | "Pending application"
  | "Already applied"
  | "Rank already held";

export type AutoRankApplicationCandidate = AutoRankRow &
  Required<Pick<AutoRankRow, "accountId" | "discordId" | "calculatedRank" | "verified">>;

export interface AutoRankApplicationSelection {
  candidates: AutoRankApplicationCandidate[];
  skipped: { rsn: string; reason: ApplicationSkipReason }[];
  limitExceeded: boolean; // candidates.length > limit
}

export function selectAutoRankApplications(
  rows: AutoRankRow[],
  history: Map<string, ApplicationHistory | null>, // keyed by accountId; null = history unavailable
  limit: number,
): AutoRankApplicationSelection;
```

Only rows with `isRankUp === true`, a `calculatedRank` and `verified` are considered. Other rows appear in neither list. Rules apply in this order, and the first match is the skip reason:

1. not `"Account"` → "Not linked"
2. history `null` → "History unavailable"
3. pending → "Pending application"
4. `latestStandardSubmissionRank` is at least the calculated rank → "Already applied"
5. `row.currentRank` or `accountRank` is at least the calculated rank → "Rank already held"

"At least" compares positions in `StandardRank.options` using `safeParse`. A held rank that isn't Standard (for example `"Administrator"`) counts as at least any rank, so the row is skipped.

- [ ] **Step 1: Write the failing tests**

```ts
it("selects a linked rank-up with no history", …);
it("ignores rows that are not rank-ups or have no verified input", …);
it.each([
  ["Not linked", /* discordMatchedBy "Nickname" */],
  ["History unavailable", /* history null */],
  ["Pending application", /* hasPendingSubmission */],
  ["Already applied", /* latest "Expert", calculated "Expert" */],
  ["Rank already held", /* accountRank "Knight", clan currentRank "Expert", calculated "Knight" */],
  ["Rank already held", /* accountRank "Administrator" */],
])("skips with %s", …);
it("selects when the latest submission was for a lower rank", …);   // latest "Striker", calculated "Expert"
it("flags the limit only when candidates exceed it", …);            // 25 candidates, limit 25 → false; 26 → true
```

- [ ] **Step 2: Run** `yarn jest app/rank-calculator/auto-ranks/select-auto-rank-applications.spec.ts` → FAIL
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** the same command → PASS
- [ ] **Step 5: Commit**: `git commit -m "feat: select members due an automatic rank application"`

### Task 9: Loading application history

**Files:**

- Create: `app/rank-calculator/auto-ranks/data-sources/fetch-application-history.ts`
- Test: `app/rank-calculator/auto-ranks/data-sources/fetch-application-history.spec.ts`

**Interfaces:**

- Produces:

```ts
export function summariseApplicationHistory(
  account: { rank: Rank | null; submissions: Pick<RankSubmission, "data" | "metadata">[] },
  notableItems: [string, ItemCategory][],
): ApplicationHistory | null; // null (and Sentry.captureException) if recalculating the latest Standard submission throws

export async function fetchApplicationHistory(
  em: EntityManager,
  accountIds: string[],
  notableItems: [string, ItemCategory][],
): Promise<Map<string, ApplicationHistory | null>>; // em.find(OSRSAccount, { id: { $in } }, { populate: ["rankSubmissions"] })
```

"Latest Standard submission" means the submission with `data.rankStructure === "Standard"` and the greatest `metadata.submittedAt`, whatever its status. Its rank is `calculatePlayerRank(data, notableItems).rank`.

- [ ] **Step 1: Write the failing tests** (for `summariseApplicationHistory`)

```ts
it("reports a pending submission", …);
it("recalculates the latest Standard submission's rank", …);        // two Standard submissions; uses the newer one (compare with calculatePlayerRank of that data)
it("ignores non-Standard submissions for the latest rank", …);      // only a Legacy submission → latestStandardSubmissionRank null
it("returns null when the latest submission cannot be recalculated", …); // jest.spyOn calculatePlayerRank → throws
```

- [ ] **Step 2: Run** `yarn jest app/rank-calculator/auto-ranks/data-sources/fetch-application-history.spec.ts` → FAIL
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit**: `git commit -m "feat: load rank application history for auto-ranking"`

### Task 10: The job lock

**Files:**

- Create: `database/with-job-lock.ts`

**Interfaces:**

- Produces:

```ts
export async function withJobLock<T>(
  name: string,
  ttlSeconds: number,
  fn: () => Promise<T>,
): Promise<{ acquired: false } | { acquired: true; result: T }>;
```

Acquire the lock with a single statement on a forked `em`, using a random `token`:

- `insert into job_lock (name, token, expires_at) values (?, ?, now() + make_interval(secs => ?)) on conflict (name) do update set token = excluded.token, expires_at = excluded.expires_at where job_lock.expires_at < now() returning token`
- A returned row means the lock was acquired.

Release it in `finally` with `delete from job_lock where name = ? and token = ?`. A killed invocation can't wedge the job, because the lock expires after `ttlSeconds`.

- [ ] **Step 1: Check it manually against the local database** (no DB-backed tests exist in the repo). With `yarn dev` running and a temporary route or script, call `withJobLock("test", 360, () => sleep(5000))` twice at once.
      Expected: one call returns `acquired: true` and the other `acquired: false`. After both finish, `select * from job_lock` is empty. Update a row to an expired `expires_at`, call again, and check it's acquired. Delete the temporary route or script.
- [ ] **Step 2: Commit**: `git commit -m "feat: add an expiring job lock"`

### Task 11: The `/api/submit-auto-ranks` route

**Files:**

- Modify: `config/constants.server.ts` (`cronSecret: z.string().min(1).optional()` from `process.env.CRON_SECRET`), `.env.test` (`CRON_SECRET="test-cron-secret"`) and `.env.sample` (`CRON_SECRET=`)
- Create: `app/api/submit-auto-ranks/route.ts`
- Test: `app/api/submit-auto-ranks/route.spec.ts` (`@jest-environment node`)

**Interfaces:**

- Consumes:
  - `buildAutoRankReport` (Task 7)
  - `fetchApplicationHistory` (Task 9)
  - `selectAutoRankApplications` (Task 8)
  - `createRankApplication` (Tasks 1 and 6)
  - `withJobLock` (Task 10)
  - `withRequestContext`
- Produces: `export const maxDuration = 300; export async function GET(request: NextRequest): Promise<NextResponse>`.

Behaviour:

- **Auth**: 401 `{ success: false }` unless `cronSecret` is set and the `authorization` header equals `` `Bearer ${cronSecret}` ``.
- **Query**: `dry_run === "true"`. `max` is parsed with `z.coerce.number().int().positive().default(25)`; an invalid value gets 400.
- **The run**:
  1. Build the report.
  2. Load the history for the `accountId`s of rank-up rows inside `withRequestContext`.
  3. Select.
- **Limit exceeded**: `Sentry.captureMessage("submit-auto-ranks: <n> eligible members exceeds the limit of <max>", "error")`, then 200 `{ success: false, reason: "Limit exceeded", eligible, skipped }`.
- **Dry run**: 200 `{ success: true, dryRun: true, wouldCreate: [{ rsn, rank }], skipped }`.
- **Otherwise**, for each candidate in turn, inside its own `withRequestContext`:
  1. `em.findOneOrFail(OSRSAccount, candidate.accountId)`
  2. `createRankApplication` with:
     - `submitterId: candidate.discordId`
     - `data: { ...verified.input, playerName: account.name, proofLink: null }`
     - `diff`: every field `null`
     - `thirdPartyData: { hasTemplePlayerStats: true, hasTempleCollectionLog: true, hasWikiSyncData: true, isTempleCollectionLogOutdated: verified.isTempleCollectionLogOutdated }`
     - `source: "Automatic"`

  Collect `created: [{ rsn, rank, autoApproved }]`. When a member fails, record `failed: [{ rsn, error }]` and call `Sentry.captureException(error, { tags: { rsn } })`, then carry on with the next member. Return 200 `{ success: true, created, skipped, failed }`.

- **Non-dry runs** are wrapped as `withJobLock("submit-auto-ranks", 360, () => Sentry.withMonitor("submit-auto-ranks", run, { schedule: { type: "crontab", value: "0 6 * * *" }, maxRuntime: 6 }))`. If the lock isn't acquired → 409 `{ success: false, reason: "Already running" }`.
- **Errors**: anything thrown outside the per-member loop → `Sentry.captureException`, 500 `{ success: false }`.

- [ ] **Step 1: Write the failing tests**

Mock `@/database/db` (`withRequestContext` calls its callback with a fake `em` whose `findOneOrFail` returns `{ name }`). Also mock `build-auto-rank-report`, `fetch-application-history`, `create-rank-application` and `with-job-lock`; the `withJobLock` mock calls `fn` and returns `{ acquired: true, result }`. Spy on `Sentry.captureMessage`, `Sentry.captureException` and `Sentry.withMonitor` (calling through). `selectAutoRankApplications` is the real function.

```ts
it("returns 401 without the bearer token", …);
it("returns 401 with the wrong token", …);
it("returns 401 when CRON_SECRET is not configured", …);              // jest.replaceProperty(serverConstants, "cronSecret", undefined)
it("returns 409 when another run holds the lock", …);                 // withJobLock → { acquired: false }
it("returns the would-be applications on a dry run without writing", …); // createRankApplication, withJobLock, withMonitor not called
it("creates nothing and alerts when the limit is exceeded", …);       // ?max=1 with 2 candidates → captureMessage, success false
it("creates applications and reports each outcome", …);               // createRankApplication called with source "Automatic", proofLink null, playerName from account
it("continues after a member fails", …);                              // first rejects, second resolves → failed 1, created 1
it("returns 500 and creates nothing when the report fails", …);       // buildAutoRankReport rejects
it("returns 400 for an invalid max", …);                              // ?max=0
```

- [ ] **Step 2: Run** `yarn jest app/api/submit-auto-ranks` → FAIL
- [ ] **Step 3: Implement the constant, the env files and the route**
- [ ] **Step 4: Run everything**

Run: `yarn jest && yarn check-types && (cd ../.. && yarn lint && yarn format:check && yarn knip)`
Expected: all PASS.

- [ ] **Step 5: Run a local dry run**

Run: `yarn dev`, then `curl -sk -H "Authorization: Bearer $CRON_SECRET" 'https://localhost:3000/api/submit-auto-ranks?dry_run=true' | jq` (set `CRON_SECRET` in `.env.local`).
Expected: a JSON body with `dryRun: true`, `wouldCreate` and `skipped`. Nothing is posted to Discord.

- [ ] **Step 6: Commit and open PR 3 (base: `feat/permanent-item-eligibility`)**: `git commit -m "feat: submit automatic rank applications from a cron endpoint"`

---

# PR 4: enable the cron (after PR 3 is deployed)

### Task 12: Production dry run and `vercel.json`

- [ ] **Step 1:** Ask the user to run `GET /api/submit-auto-ranks?dry_run=true` with the production bearer token, and to review `wouldCreate` and `skipped`.
- [ ] **Step 2:** On a new branch from `main`, add `{ "path": "/api/submit-auto-ranks", "schedule": "0 6 * * *" }` to `crons` in `vercel.json`. Commit with `chore: schedule automatic rank applications` and open PR 4.
