/** @jest-environment node */

import { http, HttpResponse } from "msw";
import { clientConstants } from "@/config/constants.client";
import { server } from "@/mocks/server";
import {
  fetchRuneProfileCollectionLog,
  requestRuneProfileCollectionLog,
} from "./fetch-runeprofile-collection-log";

const url = "https://api.runeprofile.com/v1/accounts/:username/collection-log";

describe("fetchRuneProfileCollectionLog", () => {
  it("flattens the tabs and pages into a name and count list", async () => {
    let requested: string | undefined;

    server.use(
      http.get(url, ({ params }) => {
        requested = String(params.username);

        return HttpResponse.json({
          obtained: 3,
          total: 1500,
          tabs: [
            {
              name: "Bosses",
              obtained: 2,
              total: 10,
              pages: [
                {
                  name: "Zulrah",
                  obtained: 2,
                  total: 5,
                  items: [
                    { id: 1, name: "Tanzanite fang", quantity: 1 },
                    { id: 2, name: "Pet snakeling", quantity: 2 },
                  ],
                },
              ],
            },
            {
              name: "Other",
              obtained: 1,
              total: 5,
              pages: [
                {
                  name: "Misc",
                  obtained: 1,
                  total: 5,
                  items: [{ id: 2, name: "Pet snakeling", quantity: 1 }],
                },
              ],
            },
          ],
        });
      }),
    );

    await expect(fetchRuneProfileCollectionLog("Iron Tyson")).resolves.toEqual({
      total_collections_finished: 3,
      items: [
        { name: "Tanzanite fang", count: 1 },
        { name: "Pet snakeling", count: 2 },
      ],
    });
    expect(requested).toBe("Iron Tyson");
  });

  it("identifies itself with the configured User-Agent, and no API key when none is set", async () => {
    let headers: Headers | undefined;

    server.use(
      http.get(url, ({ request }) => {
        headers = request.headers;

        return HttpResponse.json({ obtained: 0, total: 0, tabs: [] });
      }),
    );

    await fetchRuneProfileCollectionLog("Iron Tyson");

    expect(headers?.get("user-agent")).toBe(clientConstants.runeProfile.userAgent);
    expect(headers?.has("x-api-key")).toBe(false);
  });

  it.each([404, 500])("returns null when RuneProfile responds with %i", async (status) => {
    server.use(http.get(url, () => new HttpResponse(null, { status })));

    await expect(fetchRuneProfileCollectionLog("Iron Tyson")).resolves.toBeNull();
  });

  it("returns null when the response does not match the schema", async () => {
    server.use(http.get(url, () => HttpResponse.json({ nope: true })));

    await expect(fetchRuneProfileCollectionLog("Iron Tyson")).resolves.toBeNull();
  });

  describe("rate limiting", () => {
    const noDelays = { retryDelaysMs: [0, 0, 0] };
    const emptyLog = { obtained: 0, total: 0, tabs: [] };

    function respondWith(...responses: (() => Response)[]) {
      let calls = 0;

      server.use(
        http.get(url, () => {
          calls++;

          return (responses[calls - 1] ?? responses.at(-1)!)();
        }),
      );

      return () => calls;
    }

    it("retries when rate limited", async () => {
      const calls = respondWith(
        () => new HttpResponse(null, { status: 429 }),
        () => new HttpResponse(null, { status: 429, headers: { "Retry-After": "0" } }),
        () => HttpResponse.json(emptyLog),
      );

      await expect(requestRuneProfileCollectionLog("Iron Tyson", noDelays)).resolves.toEqual({
        total_collections_finished: 0,
        items: [],
      });
      expect(calls()).toBe(3);
    });

    it("throws once the retries run out, rather than reporting no collection log", async () => {
      const calls = respondWith(() => new HttpResponse(null, { status: 429 }));

      await expect(requestRuneProfileCollectionLog("Iron Tyson", noDelays)).rejects.toThrow(
        /status 429/,
      );
      expect(calls()).toBe(4);
    });

    it("returns null from the fallback wrapper when the retries run out", async () => {
      respondWith(() => new HttpResponse(null, { status: 429 }));

      await expect(fetchRuneProfileCollectionLog("Iron Tyson", noDelays)).resolves.toBeNull();
    });
  });
});
