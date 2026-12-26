import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  CheckField,
  Disclosure,
  Form,
  Loaded,
  LongTextField,
  Notice,
  Section,
  SelectField,
  SortableList,
  TextField,
  useForm,
  useUi,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";

import { api, ask, type Answer } from "../api.ts";
import { nameOf } from "../fields/describe.ts";
import { useWords } from "../i18n/words.ts";
import { wayOf } from "../lists/way.ts";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useCollection, type Collection } from "../shell/site.ts";
import { asKind, kindNames, kindOf, optionsIn, type Question } from "./questions.ts";
import { words } from "./words.ts";

const questionsOf = (collection: string) => ask("records.questions", { collection });

export function FormSettings() {
  const { collection: name } = getRouteApi("/studio/records/$collection/settings").useParams();
  const collection = useCollection(name);
  const text = useWords(words);
  const query = useQuery({
    ...questionsOf(name),
    enabled: collection?.can.changeQuestions === true,
  });
  if (!collection?.can.changeQuestions) return <NotFound />;
  return (
    <Page
      title={text.questionsTitle}
      back={{
        label: collection.label,
        link: (
          <Link
            to="/records/$collection"
            params={{ collection: name }}
            search={wayOf(name)?.address ?? {}}
          />
        ),
      }}
      saving={{
        submit: text.publish,
        done: text.published,
        needsPerson: { kind: "publish", consequence: text.publishWhy },
      }}
    >
      <Loaded from={query}>{(saved) => <Questions collection={collection} saved={saved} />}</Loaded>
    </Page>
  );
}

interface QuestionsProps {
  collection: Collection;
  saved: Answer<"records.questions">;
}

function Questions({ collection: { name, fields }, saved }: QuestionsProps) {
  const text = useWords(words);
  const { texts } = useUi();
  const client = useQueryClient();
  const [open, setOpen] = useState<string>();
  const form = useForm<{ questions: readonly Question[] }>({
    saved: { questions: saved.questions },
    check: ({ questions }) =>
      Object.fromEntries(
        questions.flatMap(({ field }, at) => [
          ...(field.label.trim() ? [] : [[`questions.${at}.label`, texts.form.missing]]),
          ...(field.kind === "select" && optionsIn(field.options.join("\n")).length < 2
            ? [[`questions.${at}.options`, text.twoOptions]]
            : []),
        ]),
      ),
    save: async ({ questions }) => {
      const cleaned = questions.map(({ id, field }) => ({
        id,
        field:
          field.kind === "select"
            ? { ...field, options: optionsIn(field.options.join("\n")) }
            : field,
      }));
      try {
        await api.call("records.save_questions", {
          collection: name,
          questions: cleaned,
          revision: saved.revision,
        });
      } catch (error) {
        if (!(error instanceof StaffRefusal) || error.code !== "condition") throw error;
        await client.query({ ...questionsOf(name), staleTime: 0 });
        return { problem: text.questionsClash };
      }
      await client.invalidateQueries({ queryKey: questionsOf(name).queryKey });
      return undefined;
    },
  });
  const { value: questions, onChange, onTakeTheirs } = form.field("questions");
  const change = (next: Question) =>
    onChange(questions.map((one) => (one.id === next.id ? next : one)));

  function add() {
    const id = crypto.randomUUID();
    onChange([...questions, { id, field: { kind: "text", label: "", optional: true } }]);
    setOpen(id);
  }

  return (
    <div className="grid max-w-2xl gap-10">
      <Section title={text.alwaysAsked} description={text.alwaysAskedWhy}>
        <ul className="border-border divide-border divide-y border-y">
          {Object.entries(fields)
            .filter(([field]) => field !== "answers")
            .map(([field, one]) => (
              <li key={field} className="py-2.5">
                {nameOf(field, one)}
              </li>
            ))}
        </ul>
      </Section>
      <Section title={text.yourQuestions} description={text.yourQuestionsWhy}>
        {onTakeTheirs && (
          <Notice
            tone="waiting"
            title={text.questionsClash}
            actions={[{ label: text.useTheirs, onAction: onTakeTheirs }]}
          >
            {text.questionsClashWhy}
          </Notice>
        )}
        <Form form={form}>
          {questions.length > 0 && (
            <SortableList
              label={text.yourQuestions}
              items={questions}
              valueOf={({ id }) => id}
              labelOf={({ field }) => field.label || text.newQuestion}
              onOrder={onChange}
            >
              {(question) => {
                const at = questions.indexOf(question);
                const mistakes = {
                  label: form.mistakeAt(`questions.${at}.label`),
                  options: form.mistakeAt(`questions.${at}.options`),
                };
                return (
                  <Disclosure
                    title={question.field.label || text.newQuestion}
                    summary={text.kinds[kindOf(question)]}
                    isOpen={open === question.id || Boolean(mistakes.label ?? mistakes.options)}
                    onOpenChange={(isOpen) => setOpen(isOpen ? question.id : undefined)}
                  >
                    <QuestionFields
                      question={question}
                      mistakes={mistakes}
                      onChange={change}
                      onRemove={() => onChange(questions.filter(({ id }) => id !== question.id))}
                    />
                  </Disclosure>
                );
              }}
            </SortableList>
          )}
          <div>
            <Button label={text.addQuestion} icon={<Plus aria-hidden />} onAction={add} />
          </div>
        </Form>
      </Section>
    </div>
  );
}

interface QuestionFieldsProps {
  question: Question;
  mistakes: { readonly label: string | undefined; readonly options: string | undefined };
  onChange: (question: Question) => void;
  onRemove: () => void;
}

function QuestionFields({ question, mistakes, onChange, onRemove }: QuestionFieldsProps) {
  const text = useWords(words);
  const { id, field } = question;
  return (
    <div className="grid gap-5 py-3">
      <TextField
        label={text.question}
        isRequired
        value={field.label}
        error={mistakes.label}
        onChange={(label) => onChange({ id, field: { ...field, label } })}
      />
      <SelectField
        label={text.kind}
        choices={kindNames.map((kind) => ({ value: kind, label: text.kinds[kind] }))}
        value={kindOf(question)}
        onChange={(kind) => kind && onChange(asKind(question, kind))}
      />
      {field.kind === "select" && (
        <LongTextField
          label={text.options}
          hint={text.optionsHint}
          isRequired
          value={field.options.join("\n")}
          error={mistakes.options}
          onChange={(lines) => {
            const [first = "", ...rest] = lines.split("\n");
            onChange({ id, field: { ...field, options: [first, ...rest] } });
          }}
        />
      )}
      <TextField
        label={text.explanation}
        hint={text.explanationHint}
        value={field.help ?? ""}
        onChange={(help) => {
          const { help: _, ...rest } = field;
          onChange({ id, field: help ? { ...rest, help } : rest });
        }}
      />
      {field.kind !== "boolean" && (
        <CheckField
          label={text.mustAnswer}
          value={!field.optional}
          onChange={(must) => onChange({ id, field: { ...field, optional: !must } })}
        />
      )}
      <div>
        <Button label={text.removeQuestion} about={field.label} onAction={onRemove} />
      </div>
    </div>
  );
}
