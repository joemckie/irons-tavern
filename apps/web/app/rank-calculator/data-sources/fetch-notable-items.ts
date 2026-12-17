import type { ItemCategory } from "@/app/schemas/items";
import { buildNotableItemList } from "../utils/build-notable-item-list";
import { fetchItemDropRates, generateRequiredItemList } from "./fetch-dropped-item-info";

export async function fetchNotableItems(): Promise<[string, ItemCategory][]> {
  const dropRates = await fetchItemDropRates([...generateRequiredItemList()]);

  return Object.entries(await buildNotableItemList(dropRates));
}
