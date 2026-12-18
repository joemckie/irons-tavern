/** @jest-environment node */

import { http, HttpResponse } from "msw";
import { server } from "@/mocks/server";
import { fetchRuneProfileCollectionLog } from "./fetch-runeprofile-collection-log";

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

  it.each([404, 429, 500])("returns null when RuneProfile responds with %i", async (status) => {
    server.use(http.get(url, () => new HttpResponse(null, { status })));

    await expect(fetchRuneProfileCollectionLog("Iron Tyson")).resolves.toBeNull();
  });

  it("returns null when the response does not match the schema", async () => {
    server.use(http.get(url, () => HttpResponse.json({ nope: true })));

    await expect(fetchRuneProfileCollectionLog("Iron Tyson")).resolves.toBeNull();
  });
});
