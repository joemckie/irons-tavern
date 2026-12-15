import { formatWikiImageUrl } from "@/app/rank-calculator/utils/format-wiki-url";
import { ItemCategory } from "@/app/schemas/items";
import { singleItem, compoundItem } from "../utils/item-builders";

export const desertTreasure2: ItemCategory = {
  image: formatWikiImageUrl("Ancient icon detail", "category"),
  items: [
    singleItem({
      name: "Awakener's orb",
      collectionLogCategory: "vardorvis",
    }),
    singleItem({
      name: "Blood quartz",
      collectionLogCategory: "vardorvis",
    }),
    singleItem({
      name: "Ice quartz",
      collectionLogCategory: "duke_sucellus",
    }),
    singleItem({
      name: "Shadow quartz",
      collectionLogCategory: "the_whisperer",
    }),
    singleItem({
      name: "Smoke quartz",
      collectionLogCategory: "the_leviathan",
    }),
    singleItem({
      name: "Chromium ingot",
      collectionLogCategory: "vardorvis",
      targetDropSources: [
        "Vardorvis#Normal",
        "The Whisperer#Normal",
        "Duke Sucellus#Normal",
        "The Leviathan#Normal",
      ],
    }),
    singleItem({
      name: "Virtus mask",
      collectionLogCategory: "vardorvis",
      targetDropSources: ["Vardorvis#Normal"],
    }),
    singleItem({
      name: "Virtus robe top",
      collectionLogCategory: "vardorvis",
      targetDropSources: ["Vardorvis#Normal"],
    }),
    singleItem({
      name: "Virtus robe bottom",
      collectionLogCategory: "vardorvis",
      targetDropSources: ["Vardorvis#Normal"],
    }),
    compoundItem({
      name: "Bellator ring",
      requiredItems: [
        { clogName: "Bellator vestige", targetDropSources: ["The Whisperer#Normal"] },
        { clogName: "Warrior ring", ignorePoints: true },
      ],
      requiredLevels: {
        Magic: 85,
        Crafting: 75,
      },
      collectionLogCategories: ["the_whisperer", "dagannoth_kings"],
    }),
    compoundItem({
      name: "Magus ring",
      requiredItems: [
        { clogName: "Magus vestige", targetDropSources: ["Duke Sucellus#Normal"] },
        { clogName: "Seers ring", ignorePoints: true },
      ],
      requiredLevels: {
        Magic: 85,
        Crafting: 75,
      },
      collectionLogCategories: ["duke_sucellus", "dagannoth_kings"],
    }),
    compoundItem({
      name: "Ultor ring",
      requiredItems: [
        { clogName: "Ultor vestige", targetDropSources: ["Vardorvis#Normal"] },
        { clogName: "Berserker ring", ignorePoints: true },
      ],
      requiredLevels: {
        Magic: 85,
        Crafting: 75,
      },
      collectionLogCategories: ["vardorvis", "dagannoth_kings"],
    }),
    compoundItem({
      name: "Venator ring",
      requiredItems: [
        { clogName: "Venator vestige", targetDropSources: ["The Leviathan#Normal"] },
        { clogName: "Archers ring", ignorePoints: true },
      ],
      requiredLevels: {
        Magic: 85,
        Crafting: 75,
      },
      collectionLogCategories: ["the_leviathan", "dagannoth_kings"],
    }),
    compoundItem({
      name: "Soulreaper axe",
      requiredItems: [
        { clogName: "Leviathan's lure", targetDropSources: ["The Leviathan#Normal"] },
        { clogName: "Siren's staff", targetDropSources: ["The Whisperer#Normal"] },
        { clogName: "Executioner's axe head", targetDropSources: ["Vardorvis#Normal"] },
        { clogName: "Eye of the Duke", targetDropSources: ["Duke Sucellus#Normal"] },
      ],
      requiredLevels: {
        Magic: 75,
      },
      collectionLogCategories: ["vardorvis", "the_leviathan", "the_whisperer", "duke_sucellus"],
    }),
    singleItem({
      name: "Baron",
      collectionLogCategory: "duke_sucellus",
    }),
    singleItem({
      name: "Butch",
      collectionLogCategory: "vardorvis",
    }),
    singleItem({
      name: "Lil'viathan",
      collectionLogCategory: "the_leviathan",
    }),
    singleItem({
      name: "Wisp",
      collectionLogCategory: "the_whisperer",
    }),
  ],
} satisfies ItemCategory;
