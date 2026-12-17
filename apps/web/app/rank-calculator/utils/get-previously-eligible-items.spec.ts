import type { RankSubmission } from "@/database/entities/rank-submission.entity";
import { getPreviouslyEligibleItems } from "./get-previously-eligible-items";

type Submission = Pick<RankSubmission, "data" | "metadata">;

function createSubmission(
  status: "Pending" | "Approved" | "Rejected",
  acquiredItems: Record<string, boolean | undefined>,
): Submission {
  return {
    data: { acquiredItems } as Submission["data"],
    metadata: { status } as Submission["metadata"],
  };
}

it("returns the Quest cape from an approved submission", () => {
  const submissions = [createSubmission("Approved", { "Quest cape": true })];

  expect(getPreviouslyEligibleItems(submissions)).toEqual(new Set(["quest cape"]));
});

it("returns the Music cape from an approved submission", () => {
  const submissions = [createSubmission("Approved", { "Music cape": true })];

  expect(getPreviouslyEligibleItems(submissions)).toEqual(new Set(["music cape"]));
});

it("ignores pending and rejected submissions", () => {
  const submissions = [
    createSubmission("Pending", { "Quest cape": true }),
    createSubmission("Rejected", { "Music cape": true }),
  ];

  expect(getPreviouslyEligibleItems(submissions)).toEqual(new Set());
});

it("ignores items that are not permanently eligible", () => {
  const submissions = [createSubmission("Approved", { "Fire cape": true })];

  expect(getPreviouslyEligibleItems(submissions)).toEqual(new Set());
});

it("ignores items saved as false", () => {
  const submissions = [createSubmission("Approved", { "Quest cape": false })];

  expect(getPreviouslyEligibleItems(submissions)).toEqual(new Set());
});
