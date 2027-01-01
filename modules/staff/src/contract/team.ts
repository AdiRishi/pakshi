import {
  PermissionSchema,
  SiteDefinitionSchema,
  StudioSchema,
  UsageDays,
  UsageReport,
} from "@repo/definition/schema";
import { ScopeBinding, ScopeChange } from "@repo/fields";
import { contract, hook, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { RoleName } from "./role.ts";

const Link = Schema.Struct({
  /** For the owner to copy. It is shown once, because Pakshi only keeps a hash of it. */
  url: Schema.String,
  /** Milliseconds since 1970. */
  expiresAt: Schema.Int,
});

const SentInvitation = Schema.Struct({ ...Link.fields, emailed: Schema.Boolean });

export const Assignment = Schema.Struct({
  /** An explicit null assigns this role to all current and future targets. */
  target: Schema.NullOr(Schema.NonEmptyString),
  role: Schema.NonEmptyString,
});
export const StoredAssignment = Schema.Struct({
  directory: Schema.NonEmptyString,
  ...Assignment.fields,
});

const access = {
  role: Schema.NonEmptyString,
  read: Schema.Boolean,
  edit: Schema.Boolean,
  publish: Schema.Boolean,
  actions: Schema.Array(Schema.String),
};
const Access = Schema.Array(
  Schema.Union([
    Schema.Struct({ kind: Schema.Literal("site"), ...access }),
    Schema.Struct({
      kind: Schema.Literal("assignment"),
      directory: StoredAssignment.fields.directory,
      target: Assignment.fields.target,
      ...access,
    }),
  ]),
);
const Counts = Schema.Array(
  Schema.Struct({
    change: ScopeChange,
    total: Schema.Int,
    missing: Schema.Int,
    moved: Schema.Int,
  }),
);
const Titles = Schema.Array(
  Schema.Struct({
    collection: Schema.String,
    id: Schema.String,
    title: Schema.String,
  }),
);
const definitions = {
  live: Schema.UndefinedOr(SiteDefinitionSchema),
  next: SiteDefinitionSchema,
};

const owners = { staff: { can: "staff.edit" } } as const;

/** The people who work on the site, and their roles. Only owners can ask for these. */
export const team = contract("staff", {
  operations: {
    usage: operation({
      says: "Shows usage and list-price estimates for this standalone site.",
      input: { days: UsageDays },
      output: Schema.Struct({
        ...UsageReport.fields,
        turnstile: Schema.optionalKey(Schema.Array(Schema.String)),
      }),
      who: owners,
      reads: true,
    }),
    list: operation({
      says: "Everybody who works on the site, and who was invited.",
      input: {},
      output: Schema.Struct({
        members: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            name: Schema.String,
            email: Schema.String,
            role: RoleName,
            hasAuthenticator: Schema.Boolean,
            /** Each person decides that for themselves. */
            getsEmails: Schema.Boolean,
          }),
        ),
        invitations: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            email: Schema.String,
            role: RoleName,
            expiresAt: Schema.Int,
            isReplacement: Schema.optionalKey(Schema.Literal(true)),
          }),
        ),
        /** Everybody has to use an authenticator app. */
        isAppRequired: Schema.Boolean,
        succession: Schema.optionalKey(
          Schema.Struct({ id: Schema.String, email: Schema.String, frozen: Schema.Boolean }),
        ),
      }),
      who: owners,
      reads: true,
    }),
    invite: operation({
      says: "Invites somebody to work on the site. A second ordinary invitation replaces the first one. To invite an owner asks for a code from the authenticator app.",
      input: { email: Schema.String, role: Schema.String },
      output: SentInvitation,
      who: owners,
      thing: "member",
    }),
    replace: operation({
      says: "Removes another member and invites them with the reviewed access, or reissues that invitation after a new review. Requires a fresh owner code.",
      input: {
        source: Schema.Union([
          Schema.Struct({
            kind: Schema.Literal("member"),
            id: Schema.NonEmptyString,
            email: Schema.String,
            role: Schema.NonEmptyString,
          }),
          Schema.Struct({ kind: Schema.Literal("invitation"), id: Schema.NonEmptyString }),
        ]),
        email: Schema.String,
        role: Schema.NonEmptyString,
        revision: Schema.NonEmptyString,
        assignments: Schema.Array(StoredAssignment),
      },
      output: SentInvitation,
      who: owners,
      log: "never",
    }),
    require_app: operation({
      says: "Asks everybody on the team to use an authenticator app, or no longer. Whoever has none connects one before they go on. It asks for a code from the owner's app.",
      input: { isRequired: Schema.Boolean },
      output: Schema.Void,
      who: owners,
      thing: "member",
    }),
    cancel_invitation: operation({
      says: "Takes an invitation back.",
      input: { id: Schema.String },
      output: Schema.Void,
      who: owners,
      thing: "member",
    }),
    assignments: operation({
      says: "Lists assignments for a member or pending replacement invitation and the collections each directory controls.",
      input: { id: Schema.NonEmptyString },
      output: Schema.Struct({
        revision: Schema.String,
        directories: Schema.Array(
          Schema.Struct({
            directory: Schema.NonEmptyString,
            collections: Schema.Array(Schema.NonEmptyString),
          }),
        ),
        assignments: Schema.Array(StoredAssignment),
      }),
      who: owners,
      reads: true,
    }),
    save_assignments: operation({
      says: "Replaces a member's assignments in one directory. An empty list removes them all.",
      input: {
        id: Schema.NonEmptyString,
        directory: Schema.NonEmptyString,
        revision: Schema.String,
        assignments: Schema.Array(Assignment),
      },
      output: Schema.Void,
      who: owners,
      thing: "assignments",
    }),
    scope_review: operation({
      says: "Shows how a prepared release would change the team's access to records.",
      input: { release: Schema.Int },
      output: Schema.Struct({
        release: Schema.Int,
        preparedAt: Schema.Int,
        live: Schema.Int,
        runtime: Schema.String,
        revision: Schema.String,
        reviewRequired: Schema.Boolean,
        approved: Schema.Boolean,
        changes: Counts,
        targets: Titles,
        people: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            name: Schema.String,
            collections: Schema.Array(
              Schema.Struct({
                collection: Schema.String,
                before: Access,
                after: Access,
              }),
            ),
          }),
        ),
      }),
      who: owners,
      reads: true,
    }),
    approve_scope: operation({
      says: "Approves the reviewed changes to record access. The release stays offline.",
      input: { release: Schema.Int, revision: Schema.NonEmptyString },
      output: Schema.Void,
      who: owners,
      // Identical retries keep the first decision and its activity line.
      log: "never",
    }),
    change_role: operation({
      says: "Gives somebody on the staff another role. It counts at once.",
      input: { id: Schema.String, role: Schema.String },
      output: Schema.Void,
      who: owners,
      thing: "member",
    }),
    remove: operation({
      says: "Takes somebody off the staff, and signs them out everywhere.",
      input: { id: Schema.String },
      output: Schema.Void,
      who: owners,
      thing: "member",
    }),
    make_password_link: operation({
      says: "A link for a colleague who forgot their password, on a site that sends no emails.",
      input: { id: Schema.String },
      output: Link,
      who: owners,
      thing: "member",
    }),

    roles: operation({
      says: "The roles of this site, and every permission that a role can have.",
      input: {},
      output: Schema.Struct({
        /** The menu and first page to preview as an owner edits a role. */
        studio: StudioSchema,
        /** The owner's is the first. Nobody can change that one. */
        roles: Schema.Array(
          Schema.Struct({
            ...RoleName.fields,
            /** What it is for, or `null` for one that the site or an owner made. */
            help: Schema.NullOr(Schema.String),
            /** With what comes with another permission. */
            can: Schema.Array(PermissionSchema),
            /** What a release took from it since an owner last saved it, as sentences. */
            lost: Schema.Array(Schema.String),
            /** How many have it, or were invited to it. */
            people: Schema.Int,
          }),
        ),
        permissions: Schema.Array(
          Schema.Struct({
            name: PermissionSchema,
            /** What somebody with it can do, as a sentence for an owner. */
            label: Schema.String,
            /** Whoever has this one has these too. */
            comesWith: Schema.Array(PermissionSchema),
          }),
        ),
      }),
      who: owners,
      reads: true,
    }),
    save_role: operation({
      says: "Makes a role, or changes what everybody with a role may do. It counts at once.",
      input: {
        /** `crypto.randomUUID()` for a new one. */
        id: Schema.NonEmptyString,
        label: Schema.String,
        can: Schema.Array(PermissionSchema),
      },
      output: Schema.Void,
      who: owners,
      thing: "role",
    }),
    delete_role: operation({
      says: "Deletes a role that nobody has.",
      input: { id: Schema.String },
      output: Schema.Void,
      who: owners,
      thing: "role",
    }),
  },
  hooks: {
    scope_counts: hook({
      says: "How many records would each changed staff restriction affect?",
      input: definitions,
      output: Counts,
      reads: true,
    }),
    scope_membership: hook({
      says: "Check the assigned targets and identify the records and directories under review.",
      input: {
        ...definitions,
        affected: Schema.Array(Schema.String),
        targets: Schema.Array(
          Schema.Struct({
            directory: Schema.String,
            target: Schema.NullOr(Schema.String),
          }),
        ),
      },
      output: Schema.Array(
        Schema.Struct({
          binding: ScopeBinding,
          records: Schema.NonEmptyString,
          directory: Schema.NonEmptyString,
        }),
      ),
      reads: true,
    }),
    scope_titles: hook({
      says: "What are these assigned records called in Studio?",
      input: { references: Schema.Array(Schema.Struct({ to: Schema.String, id: Schema.String })) },
      output: Titles,
      reads: true,
    }),
    targets: hook({
      says: "Are all these directory records still available for assignment?",
      input: { directory: Schema.String, ids: Schema.Array(Schema.String) },
      output: Schema.Boolean,
      reads: true,
    }),
    left: hook({
      says: "Somebody isn't on the team any more. Take their address out of what you send to staff.",
      input: { email: Schema.String },
      output: Schema.Void,
    }),
  },
});
