import type { CollectionDefinition } from "./site.ts";

/**
 * The names that Pakshi uses itself in each kind of collection, so that no field can have them. By
 * `updatedAt` and `deletedAt` Studio sorts its lists, also where the site can't read them. `or` is a
 * word of a filter, and `opened` says whether somebody may have the private fields.
 */
const ownNames = {
  entry: ["id", "or", "opened", "publishedAt", "language", "languages", "updatedAt", "deletedAt"],
  page: ["url", "seo"],
  record: [
    "id",
    "or",
    "opened",
    "version",
    "createdAt",
    "updatedAt",
    "deletedAt",
    "accountId",
    "account",
    "paymentId",
  ],
} as const;

type Names<Kind extends keyof typeof ownNames> = (typeof ownNames)[Kind][number];

export type OwnName<Made, HasPage> = Made extends "content" | "single"
  ? Names<"entry"> | (true extends HasPage ? Names<"page"> : never)
  : Names<"record">;

export function ownNamesOf({
  made,
  path,
}: Pick<CollectionDefinition, "made" | "path">): readonly string[] {
  if (made !== "content" && made !== "single") return ownNames.record;
  return path === undefined ? ownNames.entry : [...ownNames.entry, ...ownNames.page];
}
