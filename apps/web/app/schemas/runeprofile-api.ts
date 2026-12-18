import { z } from "zod";

export const RuneProfileCollectionLogResponse = z.object({
  obtained: z.number().nonnegative(),
  total: z.number().nonnegative(),
  tabs: z.array(
    z.object({
      pages: z.array(
        z.object({
          items: z.array(z.object({ name: z.string().min(1), quantity: z.number().nonnegative() })),
        }),
      ),
    }),
  ),
});

export type RuneProfileCollectionLogResponse = z.infer<typeof RuneProfileCollectionLogResponse>;
