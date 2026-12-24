import { spawn } from "node:child_process";

import { cloudSession, linkProject, logout, savePrivateFile, startLogin } from "@repo/cli-session";
import { createAccounts } from "@repo/cloud-client";
import {
  credentialScopeSchema,
  invitedRoleSchema,
  organizationRoleSchema,
  projectRoleSchema,
} from "@repo/cloud-contract";
import { Argument, Command, Flag } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

export const origin = Flag.String("origin").pipe(
  Flag.optional,
  Flag.map(Option.getOrUndefined),
  Flag.withDescription("Cloud control origin. Defaults to PAKSHI_CLOUD_ORIGIN or the last login"),
);

function report<A>(command: () => Promise<A>) {
  return Effect.tryPromise(command).pipe(
    Effect.flatMap((result) => Console.log(JSON.stringify(result))),
  );
}

async function signedIn(url?: string) {
  const { origin, project, token } = await cloudSession(url);
  if (!token) throw new Error("Run pakshi login to sign in to Pakshi Cloud.");
  return { origin, project, client: createAccounts(origin, token) };
}

async function linked(url?: string) {
  const { project, client } = await signedIn(url);
  if (!project) throw new Error("Use pakshi projects link to select a project for this directory.");
  return { project, client };
}

function openBrowser(url: string) {
  const command =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "rundll32.exe"
        : "xdg-open";
  const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  const browser = spawn(command, args, { detached: true, stdio: "ignore" });
  browser.once("error", () => process.stderr.write("Open the address above in a browser.\n"));
  browser.unref();
}

export const login = Command.make(
  "login",
  {
    origin,
    project: Flag.String("project").pipe(
      Flag.optional,
      Flag.map(Option.getOrUndefined),
      Flag.withDescription("Request access to this project"),
    ),
    readOnly: Flag.Boolean("read-only").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Allow project listing and source reads only"),
    ),
    browser: Flag.Boolean("browser").pipe(
      Flag.withDefault(true),
      Flag.withDescription(
        "Open the login page automatically. Use --no-browser for a remote terminal",
      ),
    ),
  },
  (options) =>
    Effect.gen(function* () {
      const pending = yield* Effect.tryPromise(() => startLogin(options));
      yield* Console.log(
        `Open ${pending.url} and enter ${pending.code} to review CLI permissions.`,
      );
      if (options.browser) openBrowser(pending.url);
      const session = yield* Effect.tryPromise((signal) => pending.wait(signal));
      yield* Console.log(JSON.stringify(session));
    }),
).pipe(Command.withDescription("Sign in to Pakshi Cloud and choose session permissions"));

const scopes = Command.make("scopes", { origin }, (options) =>
  report(async () => {
    const { client } = await signedIn(options.origin);
    return client.scopes();
  }),
).pipe(Command.withDescription("Show the permissions and expiry of this Cloud session"));

const signOut = Command.make("logout", { origin }, (options) =>
  Effect.gen(function* () {
    yield* Effect.tryPromise(() => logout(options.origin));
    yield* Console.log("Signed out of the Cloud CLI. Project links are unchanged.");
  }),
).pipe(Command.withDescription("Revoke the CLI session and remove its local credential"));

export const auth = Command.make("auth").pipe(
  Command.withDescription("Manage Cloud CLI access"),
  Command.withSubcommands([scopes, signOut]),
);

const listProjects = Command.make("list", { origin }, (options) =>
  report(async () => {
    const { client } = await signedIn(options.origin);
    return client.projects();
  }),
).pipe(Command.withDescription("List visible Cloud projects, roles and revisions"));

const project = Argument.String("project");
const email = Argument.String("email");
const link = Command.make("link", { origin, project }, (options) =>
  report(async () => {
    const { origin, client } = await signedIn(options.origin);
    const session = await client.scopes();
    if (
      session?.project !== options.project &&
      !(await client.projects()).some((item) => item.project === options.project)
    )
      throw new Error(`Missing project access for ${options.project}.`);
    await linkProject(origin, options.project);
    return {
      origin,
      project: options.project,
      requiresLogin: session?.project !== options.project,
    };
  }),
).pipe(Command.withDescription("Select the Cloud project for this directory"));

const create = Command.make(
  "create",
  {
    origin,
    project,
    organization: Flag.String("organization").pipe(Flag.optional, Flag.map(Option.getOrUndefined)),
  },
  (options) =>
    report(async () => {
      const { origin, client, project } = await signedIn(options.origin);
      if (project) throw new Error(`This directory is already linked to ${project}.`);
      const organization = options.organization ?? (await client.scopes())?.organization;
      if (!organization)
        throw new Error(
          "Run pakshi login and select a new project in the organization that will own it.",
        );
      const created = await client.createProject({ project: options.project, organization });
      await linkProject(origin, created.project);
      return created;
    }),
).pipe(
  Command.withDescription("Create a project in the approved organization and link this directory"),
);

const grants = Command.make("grants", { origin }, (options) =>
  report(async () => {
    const { project, client } = await linked(options.origin);
    return client.grants(project);
  }),
).pipe(Command.withDescription("List project roles and inherited organization access"));

const grant = Command.make(
  "grant",
  {
    origin,
    email,
    role: Argument.Literals("role", [...projectRoleSchema.options, "remove"]),
    revision: Flag.Int("revision").pipe(
      Flag.withDescription("Reviewed revision from pakshi projects list"),
    ),
  },
  (options) =>
    report(async () => {
      const { project, client } = await linked(options.origin);
      return client.grant(project, {
        email: options.email,
        role: options.role === "remove" ? null : options.role,
        revision: options.revision,
      });
    }),
).pipe(
  Command.withDescription(
    "Change or remove the project role of somebody who has accepted an invitation",
  ),
);

/** The link gives access to whoever opens it, so it goes into a private file. */
async function saveInvitation({ link, expiresAt }: { link: string; expiresAt: number }) {
  return { inviteFile: await savePrivateFile(link), expiresAt };
}

const inviteToProject = Command.make(
  "invite",
  {
    origin,
    email,
    role: Flag.Literals("role", invitedRoleSchema.options).pipe(
      Flag.withDescription("What the person may do in the project"),
    ),
  },
  (options) =>
    report(async () => {
      const { project, client } = await linked(options.origin);
      const { email, role } = options;
      return saveInvitation(await client.inviteToProject(project, { email, role }));
    }),
).pipe(
  Command.withDescription(
    "Save a private link that gives one person a project role. Invite staff in the Studio instead",
  ),
);

const credential = Command.make(
  "credential",
  {
    origin,
    scopes: Flag.Literals("scope", credentialScopeSchema.options).pipe(
      Flag.atLeast(1),
      Flag.withDescription("Repeat for each permission the CI job needs"),
    ),
    expiresIn: Flag.Int("expires-in").pipe(
      Flag.withDefault(3600),
      Flag.withDescription("Lifetime in seconds"),
    ),
  },
  (options) =>
    report(async () => {
      const { project, client } = await linked(options.origin);
      const { credential, ...receipt } = await client.issueCredential(project, {
        scopes: [...options.scopes],
        expiresAt: Date.now() + options.expiresIn * 1000,
      });
      try {
        return { ...receipt, credentialFile: await savePrivateFile(credential) };
      } catch (error) {
        await client.revokeCredential(project, receipt.id);
        throw error;
      }
    }),
).pipe(Command.withDescription("Save a scoped, expiring CI credential in a private file"));

const revoke = Command.make("revoke-credential", { origin, id: Argument.String("id") }, (options) =>
  report(async () => {
    const { project, client } = await linked(options.origin);
    await client.revokeCredential(project, options.id);
    return { project, revoked: options.id };
  }),
).pipe(Command.withDescription("Revoke a CI credential by ID"));

export const projects = Command.make("projects").pipe(
  Command.withDescription("Manage Cloud projects and access"),
  Command.withSubcommands([
    listProjects,
    create,
    link,
    grants,
    inviteToProject,
    grant,
    credential,
    revoke,
  ]),
);

const listOrganizations = Command.make("list", { origin }, (options) =>
  report(async () => {
    const { client } = await signedIn(options.origin);
    return client.organizations();
  }),
).pipe(Command.withDescription("List your organizations and membership roles"));

const organization = Argument.String("organization");
const createOrganization = Command.make("create", { origin, organization }, (options) =>
  report(async () => {
    const { client } = await signedIn(options.origin);
    return client.createOrganization(options.organization);
  }),
).pipe(Command.withDescription("Create a team organization"));

const members = Command.make("members", { origin, organization }, (options) =>
  report(async () => {
    const { client } = await signedIn(options.origin);
    return client.members(options.organization);
  }),
).pipe(Command.withDescription("List an organization's members"));

const inviteToOrganization = Command.make(
  "invite",
  {
    origin,
    organization,
    email,
    role: Flag.Literals("role", organizationRoleSchema.options).pipe(
      Flag.withDescription("Owners and admins can do everything in each of its projects"),
    ),
  },
  (options) =>
    report(async () => {
      const { client } = await signedIn(options.origin);
      const { organization, email, role } = options;
      return saveInvitation(await client.inviteToOrganization(organization, { email, role }));
    }),
).pipe(Command.withDescription("Save a private link that lets one person join the organization"));

const member = Command.make(
  "member",
  {
    origin,
    organization,
    email,
    role: Argument.Literals("role", [...organizationRoleSchema.options, "remove"]),
  },
  (options) =>
    report(async () => {
      const { client } = await signedIn(options.origin);
      const role = options.role === "remove" ? null : options.role;
      await client.setMember(options.organization, { email: options.email, role });
      return { organization: options.organization, email: options.email, role };
    }),
).pipe(
  Command.withDescription("Change or remove the role of somebody who has accepted an invitation"),
);

export const organizations = Command.make("organizations").pipe(
  Command.withDescription("Manage organization memberships"),
  Command.withSubcommands([
    listOrganizations,
    createOrganization,
    members,
    inviteToOrganization,
    member,
  ]),
);
