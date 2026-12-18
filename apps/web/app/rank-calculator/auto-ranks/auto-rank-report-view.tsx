"use client";

import { useEffect, useState } from "react";
import { Flex, Progress, Spinner, Text } from "@radix-ui/themes";
import { AutoRankTable } from "./auto-rank-table";
import type { AutoRankStreamEvent } from "./auto-rank-stream";
import { sortAutoRankRows, summariseAutoRankRows } from "./sort-auto-rank-rows";

type Rows = Extract<AutoRankStreamEvent, { type: "result" }>["rows"];

async function* readEvents(response: Response): AsyncGenerator<AutoRankStreamEvent> {
  if (!response.ok || !response.body) {
    throw new Error(`Auto-rank report request failed with status ${response.status}`);
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = "";

  while (true) {
    const { done, value } = await reader.read();

    if (done) {
      return;
    }

    const lines = (buffered + value).split("\n");

    buffered = lines.pop() ?? "";

    for (const line of lines.filter(Boolean)) {
      yield JSON.parse(line) as AutoRankStreamEvent;
    }
  }
}

export function AutoRankReportView() {
  const [progress, setProgress] = useState({ completed: 0, total: 0 });
  const [rows, setRows] = useState<Rows | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      const response = await fetch("/api/auto-ranks", { signal: controller.signal });

      try {
        for await (const event of readEvents(response)) {
          if (event.type === "progress") {
            setProgress({ completed: event.completed, total: event.total });
          } else if (event.type === "result") {
            setRows(event.rows);

            return;
          } else {
            throw new Error("The report failed on the server. Check Sentry for details.");
          }
        }
      } catch (error) {
        if (controller.signal.aborted || !(error instanceof TypeError)) {
          throw error;
        }
      }

      // The stream ended, or was cut off, without a result
      throw new Error(
        "The report was cut off before it finished, most likely by the server's time limit.",
      );
    }

    load().catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setFailure(error instanceof Error ? error : new Error(String(error)));
      }
    });

    return () => controller.abort();
  }, []);

  if (failure) {
    // Handled by the route's error boundary
    throw failure;
  }

  if (!rows) {
    const { completed, total } = progress;

    return (
      <Flex direction="column" gap="2" width="100%" maxWidth="480px">
        <Flex align="center" gap="3">
          <Spinner size="3" />
          <Text>
            {total > 0 ? `Checking members… ${completed} of ${total}` : "Loading member data…"}
          </Text>
        </Flex>
        <Progress
          aria-label="Auto-rank report progress"
          value={total > 0 ? completed : null}
          max={total > 0 ? total : undefined}
        />
      </Flex>
    );
  }

  const sortedRows = sortAutoRankRows(rows);
  const summary = Object.entries(summariseAutoRankRows(sortedRows)).filter(
    ([, count]) => count > 0,
  );

  return (
    <Flex direction="column" gap="4" width="100%">
      <Text size="2" color="gray">
        {sortedRows.length} members:{" "}
        {summary.map(([outcome, count]) => `${count} ${outcome.toLowerCase()}`).join(", ")}
      </Text>
      <AutoRankTable rows={sortedRows} />
    </Flex>
  );
}
