# Background auto-ranking: design

Agreed in a design interview on 2026-12-17. Builds on the auto-rank checker page (#136).

## Goal

A cron-triggered endpoint that creates a rank application for every linked member who is due a rank-up, going through the same flow as an application the member submitted themselves.

## Delivery

Three PRs, each branched from the previous one:

1. **Server-side rank check**: a security fix that stands alone.
2. **Permanent item eligibility**: changes how manual applications are auto-approved.
3. **Background job**.

The cron entry in `vercel.json` lands separately, after a production dry run (see the plan).

## PR 1: rank checked on the server

- New server-only `createRankApplication`, shared by manual applications and the job. It:
  - calculates the rank and total points from the submitted data with `calculatePlayerRank`;
  - posts the embed, creates the thread, adds the member (or mentions them if adding fails) and saves the `RankSubmission`;
  - auto-approves when the structure is Standard, all three third-party sources are present and nothing differs from third-party data.
- `publishRankSubmissionAction` rejects a request whose `rank` differs from the calculated rank, before anything is posted to Discord. The client no longer sends `totalPoints`, and the embed shows the server-calculated points.
- Why: today the action trusts the rank the client sends and passes it to auto-approval, so a member with fully verified data could be auto-approved into a rank they haven't earned.

## PR 2: Quest cape and Music cape keep eligibility

- `permanentlyEligibleItems` holds exactly the Quest cape and Music cape.
- **Previously eligible** means at least one submission on the same OSRS account has status `Approved` and its `data.acquiredItems` includes the item. Pending or Rejected submissions and other accounts of the same member don't count.
- **Comparison with third-party data (manual applications):**
  - Previously eligible items are left out of the comparison.
  - A Music cape claim is now flagged when WikiSync data exists, the member doesn't have the cape according to WikiSync, and they weren't previously eligible. Today the Music cape is never checked.
  - First applications for either item are still flagged.
- **Verified input (report and job):** previously eligible items are added to the acquired items of linked accounts.
- Nothing changes on the submission view page.

## PR 3: background job

- **Endpoint**: `GET /api/submit-auto-ranks`.
  - Requires `Authorization: Bearer ${CRON_SECRET}`, otherwise 401. If `CRON_SECRET` isn't configured, every request gets 401.
  - `maxDuration = 300`, and the run happens in one invocation.
- **Overlapping runs**: a lock prevents two runs at once; a second run gets 409. The lock must be released even if the invocation is killed.
- **Monitoring**: non-dry runs are wrapped in a Sentry cron monitor `submit-auto-ranks`, scheduled daily at `0 6 * * *`.
- **Pipeline**: build the bulk auto-rank report once. A pure `selectAutoRankApplications` then chooses who gets an application:
  - only rank-ups on linked accounts (`discordMatchedBy === "Account"`);
  - linked accounts whose Discord user isn't in the server get the new report skip reason "Not in Discord", which also shows on the page;
  - skip if the account has a Pending submission;
  - skip if the higher of the clan export rank and `OSRSAccount.rank` is already the same or higher.
  - Past applications don't decide the current rank. Only the Pending check and permanent unlocks (previously eligible items) use them. An automatic application is always eligible for auto-approval, so a rejected one isn't a case to handle.
- **Limit**: if more than 25 members are eligible (`?max=<n>` overrides), nothing is created, Sentry gets an error-level message, and the response lists the eligible members.
- **Dry run**: `?dry_run=true` writes nothing, posts nothing, takes no lock and doesn't check in.
- **Response**: every run returns a JSON summary of created, skipped and failed applications, with reasons. A failure for one member goes to Sentry and doesn't stop the run.
- **Creating applications**: through `createRankApplication`.
  - Data comes from the verified report input, with `playerName` set to the account's name and `proofLink: null`.
  - The comparison result is empty, so normal auto-approval applies.
  - The member's draft is left alone.
- **Marking generated applications**: `RankSubmission.metadata.source` is `"User" | "Automatic"`, and automatic applications say so in the embed.
- **Cleanup**: delete `/api/check-auto-rank` and `/api/check-all-auto-ranks`. One migration drops `osrs_account.last_notified_rank` and sets `source: "User"` on existing submissions.
- **Unchanged**: the auto-rank page, apart from the new skip reason.
