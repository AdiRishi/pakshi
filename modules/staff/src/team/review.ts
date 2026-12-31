import type { SiteDefinition } from "@repo/definition";
import { scopeBindings } from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import { StoredDefinition } from "@repo/module/host";
import {
  Call,
  Database,
  hash,
  isOneOf,
  lineFor,
  onlyRefusals,
  Refusal,
  releaseIdentity,
  rowsOf,
  staffRefusal,
  tell,
  transaction,
} from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { ownerRole } from "../contract/role.ts";
import { team } from "../contract/team.ts";
import { forStaff } from "../texts/staff/index.ts";
import { checkActiveScopes } from "./active-scopes.ts";
import { scopeImpact } from "./impact.ts";
import { isOwner, signedInOwner } from "./team.ts";
import { scopeThing } from "./things.ts";

/** Only a signed-in Studio request outside role preview receives this lookup. */
export const ReviewRuntime = Context.Reference<((release: number) => string | null) | null>(
  "@repo/staff/ReviewRuntime",
  { defaultValue: () => null },
);

const readStored = rowsOf(Schema.Struct({ preparedAt: Schema.Int, definition: Schema.String }));
const decode = Schema.decodeEffect(StoredDefinition);
const readReviewer = rowsOf(Schema.Struct({ reviewer: Schema.String }));
const readRevision = rowsOf(Schema.Struct({ revision: Schema.String }));
const readNames = rowsOf(Schema.Struct({ id: Schema.String, name: Schema.String }));
const changed = () => staffRefusal("condition", forStaff.said("review.changed"));
const unavailable = () => staffRefusal("condition", forStaff.said("review.unavailable"));

const storedRelease = Effect.fnUntraced(function* (number: number) {
  const { sql } = yield* Database;
  const [row] = yield* readStored(sql`SELECT prepared_at AS preparedAt, definition
    FROM pakshi_releases WHERE number = ${number}`);
  if (!row) return yield* staffRefusal("not_found", forStaff.said("review.gone"));
  const definition = yield* decode(row.definition).pipe(Effect.mapError(unavailable));
  return { number, preparedAt: row.preparedAt, definition, content: yield* hash(row.definition) };
});

type Stored = Effect.Success<ReturnType<typeof storedRelease>>;
type Impact = Effect.Success<ReturnType<typeof scopeImpact>>;

function assignments({ people }: Impact, side: "after" | "both") {
  const affected = new Set<string>();
  const targets = new Map<string, { directory: string; target: string | null }>();
  for (const person of people) {
    for (const { collection, before, after } of person.collections) {
      affected.add(collection);
      for (const access of side === "after" ? after : [...before, ...after]) {
        if (access.kind === "assignment") {
          const { directory, target } = access;
          targets.set(JSON.stringify([directory, target]), { directory, target });
        }
      }
    }
  }
  return { affected: [...affected], targets: [...targets.values()] };
}

const membershipOf = Effect.fnUntraced(function* (
  live: SiteDefinition | undefined,
  next: SiteDefinition,
  impact: Impact,
) {
  const { affected, targets } = assignments(impact, "after");
  const answers = yield* tell(team, "scope_membership", { live, next, affected, targets });
  const [membership] = answers;
  if (answers.length !== 1 || !membership?.length) return yield* unavailable();
  return membership;
});

const proposal = Effect.fnUntraced(function* (
  source: Stored | undefined,
  candidate: Stored,
  runtime: string | null,
) {
  const live = source?.definition;
  const next = candidate.definition;
  yield* checkActiveScopes(live);
  if (!runtime && (scopeBindings(next).size || (live && scopeBindings(live).size)))
    return yield* unavailable();
  const impact = yield* scopeImpact(live, next);
  if (!impact.reviewRequired)
    return { impact, approved: false, digest: null, recheck: Effect.void };

  const membership = membershipOf(live, next, impact);
  const evidence = yield* membership;
  const { sql } = yield* Database;
  const [access] = yield* readRevision(sql`SELECT access_revision AS revision FROM staff_setup`);
  if (!access) return yield* unavailable();
  // A retry gets a fresh release number. Only the selected Studio view depends on that number.
  const digest = yield* hash(
    JSON.stringify({
      live: source && [source.number, source.preparedAt, source.content],
      content: candidate.content,
      runtime,
      access: access.revision,
      impact,
      evidence,
    }),
  );
  const [approval] = yield* readReviewer(sql`SELECT reviewer FROM staff_scope_reviews r
    JOIN staff_users u ON u.id = r.reviewer AND u.role = ${ownerRole} WHERE r.digest = ${digest}`);
  const recheck = Effect.gen(function* () {
    if (!approval || !(yield* isOwner(approval.reviewer))) return yield* changed();
    if (!Equal.equals(evidence, yield* membership)) return yield* changed();
  });
  return { impact, approved: approval !== undefined, digest, recheck };
});

const forOwner = Effect.fnUntraced(function* (release: number) {
  const versionOf = yield* ReviewRuntime;
  const { actor, onlyReads, release: current } = yield* Call;
  if (!versionOf || onlyReads || actor !== "staff")
    return yield* staffRefusal("not_allowed", forStaff.said("role.onlyOwner"));
  const owner = yield* signedInOwner;
  const baseline = yield* releaseIdentity("live");
  if (baseline?.number !== current.number || release === current.number) return yield* changed();
  const source = yield* storedRelease(current.number);
  if (!Equal.equals(source.definition, current.definition)) return yield* changed();
  const candidate = yield* storedRelease(release);
  const runtime = versionOf(release);
  if (!runtime) return yield* unavailable();
  const result = yield* proposal(source, candidate, runtime);
  const revision = yield* hash(JSON.stringify([release, candidate.preparedAt, result.digest]));
  return { owner, source, candidate, runtime, revision, ...result };
});

export const scopeReview = Effect.fnUntraced(function* ({
  release,
}: InputOf<typeof team, "scope_review">) {
  const { source, candidate, runtime, revision, impact, approved } = yield* forOwner(release);
  const [changes] = yield* tell(team, "scope_counts", {
    live: source.definition,
    next: candidate.definition,
  });
  if (!changes) return yield* unavailable();
  const references = assignments(impact, "both").targets.flatMap(({ directory, target }) =>
    target === null ? [] : [{ to: directory, id: target }],
  );
  const [targets = []] = references.length ? yield* tell(team, "scope_titles", { references }) : [];
  const { sql } = yield* Database;
  const ids = impact.people.map(({ id }) => id);
  const names = yield* readNames(
    sql`SELECT id, name FROM staff_users WHERE ${isOneOf(sql, "id", ids)}`,
  );
  const byId = new Map(names.map(({ id, name }) => [id, name]));
  const people = impact.people.map((person) => ({
    ...person,
    name: byId.get(person.id)!,
  }));
  return {
    release,
    preparedAt: candidate.preparedAt,
    live: source.number,
    runtime,
    revision,
    reviewRequired: impact.reviewRequired,
    approved,
    changes,
    targets,
    people,
  };
}, transaction);

export const approveScope = Effect.fnUntraced(function* ({
  release,
  revision,
}: InputOf<typeof team, "approve_scope">) {
  const current = yield* forOwner(release);
  if (!current.digest || current.revision !== revision) return yield* changed();
  if (current.approved) return;
  const { sql } = yield* Database;
  yield* sql`INSERT OR REPLACE INTO staff_scope_reviews (digest, reviewer)
    VALUES (${current.digest}, ${current.owner.id})`;
  const { statement } = yield* lineFor({
    operation: "staff.approve_scope",
    did: "staff.staff.did.staff.approve_scope",
    before: scopeThing(release, false),
    thing: scopeThing(release, true),
  });
  yield* statement;
});

/**
 * Probe with the candidate's enforcing Runtime identity, or null if unavailable. At activation run
 * the check again, activate the release and run commit, all in the same database transaction.
 */
export const checkScopeReview = Effect.fn("staff.checkScopeReview")(
  function* (runtime: string | null) {
    const { release } = yield* Call;
    const baseline = yield* releaseIdentity("live");
    const source = baseline && (yield* storedRelease(baseline.number));
    const candidate = yield* storedRelease(release.number);
    if (!Equal.equals(candidate.definition, release.definition)) return yield* changed();
    const { impact, approved, recheck } = yield* proposal(source, candidate, runtime);
    if (impact.reviewRequired && !approved)
      return yield* new Refusal({
        code: "condition",
        message: `A staff administrator must review record access for release ${release.number} in the live Studio under Settings, Team.`,
      });
    const commit = Effect.gen(function* () {
      const live = yield* releaseIdentity("live");
      if (live?.number !== candidate.number || live.prepared_at !== candidate.preparedAt)
        return yield* changed();
      yield* checkActiveScopes(candidate.definition);
      yield* recheck;
    }).pipe(onlyRefusals);
    return { commit };
  },
  transaction,
  onlyRefusals,
);
