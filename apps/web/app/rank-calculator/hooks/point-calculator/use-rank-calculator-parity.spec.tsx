import type { ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import type { ItemCategory } from "@/app/schemas/items";
import { RankStructure } from "@/app/schemas/rank-calculator";
import { earlyGamePlayer, endGamePlayer, midGamePlayer } from "@/mocks/misc/form-data";
import { MockFormProvider } from "@/test-utils/mock-form-provider";
import { ItemListProvider } from "../../contexts/item-list-context";
import { calculatePlayerRank } from "../../utils/calculators/calculate-player-rank";
import { useRankCalculator } from "./use-rank-calculator";

const items: [string, ItemCategory][] = [
  [
    "Early game",
    {
      items: [
        { image: "", name: "Tome of fire", points: 50 },
        { image: "", name: "Zombie axe", points: 20 },
        { image: "", name: "Rift guardian", points: 10 },
      ],
    },
  ],
  [
    "Mid game",
    {
      items: [
        { image: "", name: "Abyssal bludgeon", points: 200 },
        { image: "", name: "Brimstone ring", points: 150 },
        { image: "", name: "Hydras claw", points: 500 },
      ],
    },
  ],
];

const fixtures = { earlyGamePlayer, midGamePlayer, endGamePlayer };

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(new Date("2026-11-27"));
});

afterEach(() => {
  jest.useRealTimers();
});

describe.each(Object.entries(fixtures))("%s", (_name, fixture) => {
  it.each(RankStructure.options)(
    "the client hook matches the server calculator for the %s structure",
    (rankStructure) => {
      const defaultValues = { ...fixture, rankStructure };
      const wrapper = ({ children }: { children: ReactNode }) => (
        <MockFormProvider defaultValues={defaultValues}>
          <ItemListProvider itemList={items}>{children}</ItemListProvider>
        </MockFormProvider>
      );

      const { result } = renderHook(() => useRankCalculator(), { wrapper });

      expect({ rank: result.current.rank, totalPoints: result.current.pointsAwarded }).toEqual(
        calculatePlayerRank(defaultValues, items),
      );
    },
  );
});
