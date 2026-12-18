/**
 * @jest-environment node
 */

import type { RankSubmission } from "@/database/entities/rank-submission.entity";
import { summariseApplicationHistory } from "./fetch-application-history";

type Submission = Pick<RankSubmission, "metadata">;

function submission(status: "Pending" | "Approved" | "Rejected"): Submission {
  return { metadata: { status } as Submission["metadata"] };
}

describe("summariseApplicationHistory", () => {
  it("reports a pending submission", () => {
    expect(
      summariseApplicationHistory({
        rank: "Striker",
        submissions: [submission("Approved"), submission("Pending")],
      }),
    ).toEqual({ accountRank: "Striker", hasPendingSubmission: true });
  });

  it("reports no pending submission when none are pending", () => {
    expect(
      summariseApplicationHistory({ rank: null, submissions: [submission("Rejected")] }),
    ).toEqual({ accountRank: null, hasPendingSubmission: false });
  });
});
