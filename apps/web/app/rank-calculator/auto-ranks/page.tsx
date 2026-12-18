import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Flex, Heading, Text } from "@radix-ui/themes";
import { auth } from "@/auth";
import { userCanModerateSubmission } from "../view/[submissionId]/utils/user-can-moderate-submission";
import { AutoRankReportView } from "./auto-rank-report-view";

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const instant = false;

export default async function AutoRanksPage() {
  await connection();

  const session = await auth();

  if (!userCanModerateSubmission(session?.user?.permissions)) {
    notFound();
  }

  return (
    <Flex direction="column" gap="4" p="6" align="start">
      <Heading>Auto-rank checker</Heading>
      <Text size="2" color="gray">
        Ranks are only calculated for members with a verified collection log and WikiSync data (from
        RuneProfile when either is missing) and TempleOSRS stats, using the Standard rank structure.
        RuneProfile has no music data, so the Music cape is only verified through WikiSync. Draft
        submissions are never used. Join dates and current ranks come from the in-game clan export,
        and members missing from it are marked as not in the clan. Tavern Diary bonuses come from
        Discord roles, found through a linked account or an exact server nickname.
      </Text>
      <AutoRankReportView />
    </Flex>
  );
}
