import { site } from "../site";
import type { DeedKind } from "./kinds";

const pageSize = 50;

/** What was done, the newest first. */
export async function listDeeds(
  where: {
    readonly project?: string;
    readonly person?: string;
    readonly projectName?: string;
    readonly by?: { readonly contains: string };
    readonly what?: { readonly in: readonly DeedKind[] };
  },
  cursor: string | null = null,
) {
  const { items, nextCursor } = await site.system.data.deeds.list({
    where,
    orderBy: { createdAt: "desc" },
    limit: pageSize,
    ...(cursor !== null && { cursor }),
  });
  return {
    items: items.map(({ id, what, by, deployKey, projectName, about, state, createdAt }) => ({
      id,
      what,
      by,
      deployKey,
      project: projectName,
      about,
      state,
      at: createdAt,
    })),
    nextCursor,
  };
}
