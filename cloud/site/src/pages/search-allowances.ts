import { Refused } from "@repo/cloud-contract";
import type { SearchEdit, SearchRequest } from "@repo/cloud-projects";
import { startOfDay } from "@repo/definition/time";
import { action, field, query } from "pakshi";
import { z } from "zod";

import { orNotFound, orRefuse, refusals } from "../command/answers";
import { holds, openAsAdministrator } from "../people/people";
import { authorize, hasChanged, save, type By } from "../people/save";
import { openPlatform } from "../platform";
import { site } from "../site";

async function searchAllowances(by: By, request: SearchRequest) {
  // A recoverable deletion keeps its host assignment until the platform confirms removal.
  const projects = await site.system.data.projects.all({
    orderBy: { name: "asc" },
    include: { organization: true },
  });
  const inventory = projects.map(({ id: projectId, organizationId, ownership }) => ({
    projectId,
    organizationId,
    ownership,
  }));
  const { accountId } = by.actor;
  const result = await openPlatform().searchAllowances(
    { accountId, grant: by.right.id },
    inventory,
    request,
    request.kind === "apply" ? authorize(() => save(by, () => {})) : () => holds(by.right),
  );
  const names = projects.map(({ id, name, organization }) => ({
    id,
    name,
    organization: organization?.name,
  }));
  const actors =
    result.kind === "current"
      ? await Promise.all(
          [...new Set(result.history.map((change) => change.accountId))].map(async (id) => ({
            id,
            email: (await site.system.accounts.get({ id }))?.email,
          })),
        )
      : [];
  if ((await openAsAdministrator({ id: accountId })).right.id !== by.right.id) throw hasChanged();
  return { result, names, actors };
}

export const readSearchAllowances = query({
  signedIn: true,
  run: async ({ account }) => {
    const { result, names, actors } = await orNotFound(
      openAsAdministrator(account).then((by) => searchAllowances(by, { kind: "read" })),
    );
    if (result.kind !== "current") throw hasChanged();
    return { ...result, names, actors };
  },
});

const ceiling = field.number({ optional: true, min: 0 });

export const reviewSearchAllowances = action({
  signedIn: true,
  refresh: false,
  input: {
    revision: field.number({ min: 0 }),
    kind: field.select({ options: ["defaults", "exception", "inherit", "undo"] }),
    installation: ceiling,
    organization: ceiling,
    site: ceiling,
    projectId: field.text({ optional: true }),
    expires: field.date({ optional: true }),
    reason: field.text({ maxLength: 500 }),
  },
  refusals,
  run: ({ account, input, refuse }) =>
    orRefuse(refuse, async () => {
      const by = await openAsAdministrator(account);
      const { revision, kind, installation, organization, site: limit, projectId } = input;
      const reason = input.reason.trim();
      if (!reason) throw new Refused({ reason: "Give a reason for the change." });
      let edit: SearchEdit;
      if (kind === "defaults") edit = { kind, installation, organization, site: limit };
      else if (kind === "undo") edit = { kind };
      else {
        if (!projectId || !z.uuid().safeParse(projectId).success) throw hasChanged();
        if (kind === "inherit") edit = { kind, projectId };
        else {
          const expires = input.expires === null ? null : startOfDay(input.expires, "UTC");
          if (expires !== null && expires <= site.now().getTime())
            throw new Refused({ reason: "Choose a future expiry date in UTC." });
          edit = { kind, projectId, limit, expires };
        }
      }
      const { result, names } = await searchAllowances(by, {
        kind: "review",
        revision,
        edit,
        reason,
      });
      if (result.kind !== "review") throw hasChanged();
      return { ...result, names };
    }),
});

export const applySearchAllowances = action({
  signedIn: true,
  refresh: false,
  input: { token: field.text() },
  refusals,
  run: ({ account, input, refuse }) =>
    orRefuse(refuse, async () => {
      const by = await openAsAdministrator(account);
      if (!z.uuid().safeParse(input.token).success) throw hasChanged();
      const { result } = await searchAllowances(by, { kind: "apply", token: input.token });
      if (result.kind !== "applied") return { kind: "stale" } as const;
      return result;
    }),
});
