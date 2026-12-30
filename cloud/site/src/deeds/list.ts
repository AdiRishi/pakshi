import { site } from "../site";
import type { DeedKind } from "./kinds";

const pageSize = 50;

/** What was done, the newest first. */
export async function listDeeds(
  where: {
    readonly project?: string;
    readonly person?: string;
    readonly organization?: string;
    readonly what?: { readonly in: readonly DeedKind[] };
  },
  cursor: string | null = null,
  /** Finds who did something, and also the person, organization or site that it was done to. */
  search: string | null = null,
) {
  const typed = search?.trim() ? { contains: search.trim().toLowerCase() } : null;
  const { items, nextCursor } = await site.system.data.deeds.list({
    where: {
      ...where,
      ...(typed && {
        or: [{ by: typed }, { about: typed }, { projectName: typed }, { organizationName: typed }],
      }),
    },
    orderBy: { createdAt: "desc" },
    limit: pageSize,
    ...(cursor !== null && { cursor }),
  });
  return {
    items: items.map(
      ({
        id,
        what,
        by,
        deployKey,
        projectName,
        organizationName,
        role,
        about,
        state,
        createdAt,
      }) => ({
        id,
        what,
        by,
        deployKey,
        project: projectName,
        organizationName,
        role,
        about,
        state,
        at: createdAt,
      }),
    ),
    nextCursor,
  };
}
