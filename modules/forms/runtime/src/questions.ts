import { InvalidRelease, type Database, type Statement } from "@pakshi/runtime";
import {
  initialQuestions,
  validateQuestions,
  type Draft,
  type DraftResult,
  type FormDefinition,
  type FormsOptions,
  type FormSummary,
  type PublishedForm,
  type PublishResult,
} from "@repo/forms-contract";
import { and, desc, eq, sql } from "drizzle-orm";
import * as Effect from "effect/Effect";

import { drafts, revisions } from "./tables.js";
import { expireObsolete } from "./uploads.js";

function publishedForm(
  { features, locales }: FormDefinition,
  { revision, questions }: Pick<PublishedForm, "revision" | "questions">,
): PublishedForm {
  return { revision, questions, ...(features && { features }), ...(locales && { locales }) };
}

/** Reads and changes the questions. Staff own them once a form has been installed. */
export function openQuestions(
  { db, run, batch }: Database["Service"],
  { definitions: declared, notify, webhook }: FormsOptions,
) {
  const definitions = new Map(Object.entries(declared));

  const get = Effect.fnUntraced(function* (form: string) {
    const definition = definitions.get(form);
    if (!definition) return null;
    const [latest] = yield* run(
      db
        .select()
        .from(revisions)
        .where(eq(revisions.form, form))
        .orderBy(desc(revisions.revision))
        .limit(1),
    );
    return latest ? publishedForm(definition, latest) : null;
  });

  /** A release must be able to show the questions that staff have already published. */
  const prepare = Effect.fnUntraced(function* () {
    const seeds: Statement[] = [];
    const problems: string[] = [];
    const published: string[] = [];
    for (const [form, definition] of definitions) {
      const current = yield* get(form);
      const questions = current?.questions ?? initialQuestions(definition);
      const refused = validateQuestions(definition, questions);
      const mistakes = validateQuestions({ ...definition, required: {} }, []);
      for (const [id, reason] of refused) problems.push(`forms.${form}.${id}: ${reason}`);
      if (current) {
        if (refused.size > mistakes.size) published.push(form);
        continue;
      }
      seeds.push(
        db.insert(revisions).values({ form, revision: 1, questions }).onConflictDoNothing(),
        db.insert(drafts).values({ form, version: 1, questions }).onConflictDoNothing(),
      );
    }
    for (const form of published)
      problems.push(
        `The live site already shows the ${form} form with these questions. Change them in Studio and publish the form, then deploy or roll back again. If Studio refuses the change, first deploy a release that declares both the old and the new controls and does not require the question. Publish the form, then deploy this release.`,
      );
    if (problems.length) return yield* new InvalidRelease({ message: problems.join("\n") });
    const [seed, ...others] = seeds;
    return seed ? Effect.asVoid(batch([seed, ...others])) : Effect.void;
  });

  const list = Effect.fnUntraced(function* () {
    const forms: FormSummary[] = [];
    for (const [id, { controls, required }] of [...definitions].sort(([a], [b]) =>
      a < b ? -1 : 1,
    )) {
      const form = yield* get(id);
      if (!form) continue;
      forms.push({
        id,
        ...form,
        controls,
        required,
        notification: notify ?? null,
        webhook: webhook ?? null,
      });
    }
    return forms;
  });

  const draft = Effect.fnUntraced(function* (form: string) {
    if (!definitions.has(form)) return null;
    const [found = null] = yield* run(
      db
        .select({ version: drafts.version, questions: drafts.questions })
        .from(drafts)
        .where(eq(drafts.form, form)),
    );
    return found;
  });

  const reviewed = (form: string, version: number) =>
    and(eq(drafts.form, form), eq(drafts.version, version));
  const nextVersion = { version: sql`${drafts.version} + 1` };

  const saveDraft = Effect.fnUntraced(function* (
    form: string,
    { version, questions }: Draft,
  ): Effect.fn.Return<DraftResult | null, Error> {
    if (!definitions.has(form)) return null;
    const [saved] = yield* run(
      db
        .update(drafts)
        .set({ ...nextVersion, questions })
        .where(reviewed(form, version))
        .returning({ version: drafts.version }),
    );
    if (!saved) return { status: "conflict" };
    return { status: "saved", draft: { version: saved.version, questions } };
  });

  const publish = Effect.fnUntraced(function* (
    form: string,
    version: number,
  ): Effect.fn.Return<PublishResult | null, Error> {
    const definition = definitions.get(form);
    if (!definition) return null;
    const current = yield* draft(form);
    if (current?.version !== version) return { status: "conflict" };
    const { questions } = current;
    const errors = validateQuestions(definition, questions);
    if (errors.size) return { status: "invalid", errors: Object.fromEntries(errors) };
    const [[published]] = yield* batch([
      db
        .insert(revisions)
        .select(
          sql`SELECT ${drafts.form},
              (SELECT max(${revisions.revision}) + 1 FROM ${revisions} WHERE ${revisions.form} = ${form}),
              ${drafts.questions}
            FROM ${drafts} WHERE ${reviewed(form, version)}`,
        )
        .returning({ revision: revisions.revision }),
      db.update(drafts).set(nextVersion).where(reviewed(form, version)),
      expireObsolete(db, form),
    ]);
    if (!published) return { status: "conflict" };
    return {
      status: "published",
      form: publishedForm(definition, { revision: published.revision, questions }),
    };
  });

  const has = (form: string) => definitions.has(form);
  return { has, get, prepare, list, draft, saveDraft, publish };
}

export type Questions = ReturnType<typeof openQuestions>;
