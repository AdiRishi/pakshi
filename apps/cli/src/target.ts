import { cloudSession } from "@repo/cli-session";
import { createAccounts } from "@repo/cloud-client";
import { projectSchema } from "@repo/domains";
import { Flag } from "effect/cli";
import * as Option from "effect/Option";

/** Names a standalone site. */
export const target = {
  accountId: Flag.String("account-id").pipe(Flag.withDescription("Cloudflare account ID")),
  name: Flag.String("name").pipe(Flag.withDescription("Standalone Site Worker name")),
};

export const origin = Flag.String("origin").pipe(
  Flag.optional,
  Flag.map(Option.getOrUndefined),
  Flag.withDescription("Cloud control origin. Defaults to PAKSHI_CLOUD_ORIGIN or the last login"),
);

const optional = (name: string, description: string) =>
  Flag.String(name).pipe(
    Flag.optional,
    Flag.map(Option.getOrUndefined),
    Flag.withDescription(description),
  );

/** Names a site on either host. */
export const site = {
  accountId: optional("account-id", "Cloudflare account ID of a standalone site"),
  name: optional("name", "Site Worker name of a standalone site"),
  project: optional("project", "Cloud project. Defaults to the one linked to this folder"),
  origin,
};

export interface SiteFlags {
  readonly accountId: string | undefined;
  readonly name: string | undefined;
  readonly project: string | undefined;
  readonly origin: string | undefined;
}

export async function signedIn(url?: string) {
  const { origin, project, token } = await cloudSession(url);
  if (!token) throw new Error("Run pakshi login to sign in to Pakshi Cloud.");
  return { origin, project, client: createAccounts(origin, token) };
}

async function cloudProject(options: SiteFlags, newFolder?: string) {
  const session = await signedIn(options.origin);
  const project = options.project ?? newFolder ?? session.project;
  if (!project)
    throw new Error("Name a Cloud project with --project, or link one with pakshi projects link.");
  if (!projectSchema.safeParse(project).success)
    throw new Error(`${project} is not the name of a Cloud project. Name it with --project.`);
  return { ...session, project };
}

/**
 * With an account and a name it is a standalone site, and otherwise a Pakshi Cloud project. A new
 * folder has no linked project yet, so its own name stands for one.
 */
export async function findSite(options: SiteFlags, newFolder?: string) {
  const { accountId, name, project, origin } = options;
  if (accountId === undefined && name === undefined) {
    const cloud = await cloudProject(options, newFolder).catch((error: Error) => {
      throw new Error(
        `${error.message}\nFor a site in your own Cloudflare account, add --account-id and --name.`,
      );
    });
    console.error(`Pakshi Cloud project ${cloud.project}`);
    return { host: "cloud", ...cloud } as const;
  }
  if (accountId === undefined || name === undefined)
    throw new Error("A site in your own Cloudflare account needs both --account-id and --name.");
  if (project !== undefined || origin !== undefined)
    throw new Error(
      "--project and --origin are for Pakshi Cloud. Leave out --account-id and --name.",
    );
  return { host: "standalone", accountId, name } as const;
}

export type Site = Awaited<ReturnType<typeof findSite>>;
export type CloudSite = Extract<Site, { host: "cloud" }>;
