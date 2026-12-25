import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ask, type Answer } from "../api.ts";
import { Button, IconButton } from "../components/button.tsx";
import { Checkbox } from "../components/checkbox.tsx";
import { controlClass, Field, TextField } from "../components/field.tsx";
import { LeaveGuard } from "../components/leave-guard.tsx";
import { Select } from "../components/select.tsx";
import { SortableList, SortableRow } from "../components/sortable.tsx";
import { Alert, Loading, LoadFailed, Notice } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { nameOf } from "../fields/describe.ts";
import { Page } from "../layout/page.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { useCollection, type Collection } from "../shell/site.ts";

const route = getRouteApi("/studio/messages/$form/questions");

type Saved = Answer<"records.questions">;
type Question = Saved["questions"][number];

/** What somebody can ask for, in the order of how often people do. */
const kinds = {
  text: { kind: "text" },
  long: { kind: "text", multiline: true },
  email: { kind: "text", format: "email" },
  phone: { kind: "text", format: "phone" },
  one: { kind: "select" },
  several: { kind: "select", many: true },
  boolean: { kind: "boolean" },
  number: { kind: "number" },
  date: { kind: "date" },
} as const;
type Kind = keyof typeof kinds;
const kindNames = [
  "text",
  "long",
  "email",
  "phone",
  "one",
  "several",
  "boolean",
  "number",
  "date",
] as const satisfies readonly Kind[];

function kindOf({ field }: Question): Kind {
  if (field.kind === "select") return field.many ? "several" : "one";
  if (field.kind !== "text") return field.kind;
  if (field.format === "email" || field.format === "phone") return field.format;
  return field.multiline ? "long" : "text";
}

/** Keeps the words of a question when its kind changes. */
function asKind({ id, field }: Question, kind: Kind): Question {
  const { label, help, optional } = field;
  const words = {
    label,
    ...(help !== undefined && { help }),
    ...(optional !== undefined && { optional }),
  };
  const next = kinds[kind];
  if (next.kind === "select")
    return {
      id,
      field: { ...next, ...words, options: field.kind === "select" ? field.options : ["", ""] },
    };
  return { id, field: { ...next, ...words } };
}

export function QuestionsPage() {
  const { t } = useTranslation();
  const { form } = route.useParams();
  const collection = useCollection(form);
  const query = useQuery({
    ...ask("records.questions", { form }),
    enabled: collection?.can.changeQuestions === true,
    // A page that somebody writes in must not change under their hands.
    refetchOnWindowFocus: false,
    gcTime: 0,
  });
  if (!collection?.can.changeQuestions) return <NotFound />;
  return (
    <Page
      title={t("questions.title")}
      note={collection.label}
      back={{ to: { to: "/messages/$form", params: { form } }, label: collection.label }}
      width="text"
    >
      {query.data && <Questions collection={collection} saved={query.data} />}
      {query.isPending && <Loading rows={4} />}
      {query.isLoadingError && <LoadFailed error={query.error} retry={() => query.refetch()} />}
    </Page>
  );
}

function Questions({ collection, saved }: { collection: Collection; saved: Saved }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const client = useQueryClient();
  const query = ask("records.questions", { form: collection.name });
  const [base, setBase] = useState(saved);
  const [questions, setQuestions] = useState<readonly Question[]>(saved.questions);
  const [open, setOpen] = useState<string>();
  const [tried, setTried] = useState(false);
  const [theirs, setTheirs] = useState<Saved>();
  const isChanged = JSON.stringify(questions) !== JSON.stringify(base.questions);

  const save = useMutation({
    mutationFn: async (revision: string | null) => {
      const cleaned = questions.map((question) => ({
        ...question,
        field:
          question.field.kind === "select"
            ? { ...question.field, options: optionsOf(question.field.options) }
            : question.field,
      }));
      try {
        const answer = await api.call("records.save_questions", {
          form: collection.name,
          questions: cleaned,
          revision,
        });
        return { ...answer, questions: cleaned };
      } catch (error) {
        if (!(error instanceof StaffRefusal) || error.code !== "condition") throw error;
        setTheirs(await client.query({ ...query, staleTime: 0 }));
        return undefined;
      }
    },
    onSuccess: (answer) => {
      if (!answer) return;
      setBase(answer);
      setQuestions(answer.questions);
      setTheirs(undefined);
      setTried(false);
      toasts.add({ title: t("questions.saved") });
    },
  });

  const isUnfinished = ({ field }: Question) =>
    !field.label.trim() ||
    (field.kind === "select" && field.options.filter((option) => option.trim()).length < 2);
  const change = (next: Question) =>
    setQuestions(questions.map((one) => (one.id === next.id ? next : one)));

  function add() {
    const id = crypto.randomUUID();
    setQuestions([...questions, { id, field: { kind: "text", label: "", optional: true } }]);
    setOpen(id);
  }

  return (
    <>
      <p className="mb-6 max-w-[60ch] text-pretty">{t("questions.help")}</p>
      <h2 className="mb-2 text-lg">{t("questions.fromSite")}</h2>
      <p className="text-muted-foreground mb-8 text-pretty">
        {Object.entries(collection.fields)
          .filter(([name]) => name !== "answers")
          .map(([name, field]) => nameOf(name, field))
          .join(", ")}
      </p>
      <h2 className="mb-3 text-lg">{t("questions.yours")}</h2>
      {theirs && (
        <div className="mb-4">
          <Notice
            tone="attention"
            action={
              <>
                <Button onClick={() => save.mutate(theirs.revision)}>
                  {t("saving.keepYours")}
                </Button>
                <Button
                  onClick={() => {
                    setBase(theirs);
                    setQuestions(theirs.questions);
                    setTheirs(undefined);
                  }}
                >
                  {t("saving.useTheirs")}
                </Button>
              </>
            }
          >
            {t("questions.clash", {
              theirs: theirs.questions.map(({ field }) => field.label).join(", ") || "0",
            })}
          </Notice>
        </div>
      )}
      <SortableList
        items={questions}
        nameOf={({ field }) => field.label || t("questions.new")}
        disabled={false}
        onChange={setQuestions}
      >
        {(question) => (
          <SortableRow
            key={question.id}
            id={question.id}
            name={question.field.label || t("questions.new")}
            disabled={false}
            summary={
              <span className="flex min-w-0 flex-1 items-baseline gap-3">
                <span className="truncate font-medium">
                  {question.field.label || t("questions.new")}
                </span>
                <span className="text-muted-foreground shrink-0 text-sm">
                  {t(`questions.kinds.${kindOf(question)}`)}
                </span>
              </span>
            }
            panel={{
              isOpen: open === question.id || (tried && isUnfinished(question)),
              onToggle: () => setOpen(open === question.id ? undefined : question.id),
              children: (
                <QuestionFields
                  question={question}
                  tried={tried}
                  onChange={change}
                  onRemove={() => setQuestions(questions.filter(({ id }) => id !== question.id))}
                />
              ),
            }}
          />
        )}
      </SortableList>
      <div className="mt-3">
        <Button icon={<Plus aria-hidden />} onClick={add}>
          {t("questions.add")}
        </Button>
      </div>
      {save.error && (
        <div className="mt-6">
          <Alert>{explain(save.error)}</Alert>
        </div>
      )}
      <div className="mt-8">
        <Button
          variant="primary"
          pending={save.isPending}
          disabled={!isChanged || theirs !== undefined}
          onClick={() => {
            setTried(true);
            if (!questions.some(isUnfinished)) save.mutate(base.revision);
          }}
        >
          {t("questions.save")}
        </Button>
      </div>
      <LeaveGuard isUnsaved={() => isChanged} warns={isChanged} />
    </>
  );
}

function optionsOf([first, ...rest]: readonly [string, ...string[]]): [string, ...string[]] {
  const filled = [first, ...rest].map((option) => option.trim()).filter(Boolean);
  const [one = first, ...others] = [...new Set(filled)];
  return [one, ...others];
}

interface QuestionFieldsProps {
  question: Question;
  tried: boolean;
  onChange: (question: Question) => void;
  onRemove: () => void;
}

function QuestionFields({ question, tried, onChange, onRemove }: QuestionFieldsProps) {
  const { t } = useTranslation();
  const { id, field } = question;
  return (
    <div className="grid grid-cols-1 gap-5">
      <TextField
        label={t("questions.question")}
        value={field.label}
        onChange={({ target }) => onChange({ id, field: { ...field, label: target.value } })}
        error={tried && !field.label.trim() ? t("fields.required") : undefined}
      />
      <Field label={t("questions.kind")}>
        {(control) => (
          <div className="max-w-80">
            <Select
              {...control}
              value={kindOf(question)}
              onChange={({ target }) => {
                const kind = kindNames.find((name) => name === target.value);
                if (kind) onChange(asKind(question, kind));
              }}
            >
              {kindNames.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`questions.kinds.${kind}`)}
                </option>
              ))}
            </Select>
          </div>
        )}
      </Field>
      {field.kind === "select" && (
        <Options
          options={field.options}
          tried={tried}
          onChange={(options) => onChange({ id, field: { ...field, options } })}
        />
      )}
      <TextField
        label={t("questions.explanation")}
        tag={t("fields.optional")}
        value={field.help ?? ""}
        onChange={({ target }) => {
          const { help: _, ...rest } = field;
          onChange({ id, field: target.value ? { ...rest, help: target.value } : rest });
        }}
      />
      {field.kind !== "boolean" && (
        <Checkbox
          label={t("questions.mustAnswer")}
          checked={!field.optional}
          onChange={(must) => onChange({ id, field: { ...field, optional: !must } })}
        />
      )}
      <div>
        <Button icon={<Trash2 aria-hidden />} onClick={onRemove}>
          {t("questions.remove")}
        </Button>
      </div>
    </div>
  );
}

interface OptionsProps {
  options: readonly [string, ...string[]];
  tried: boolean;
  onChange: (options: [string, ...string[]]) => void;
}

function Options({ options, tried, onChange }: OptionsProps) {
  const { t } = useTranslation();
  const [first, ...rest] = options;
  const write = (place: number, text: string) =>
    onChange([
      place === 0 ? text : first,
      ...rest.map((option, index) => (index + 1 === place ? text : option)),
    ]);
  const isMissing = tried && options.filter((option) => option.trim()).length < 2;
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1.5 font-medium">{t("questions.answers")}</legend>
      {options.map((option, index) => (
        <div key={index} className="flex gap-1">
          <input
            aria-label={t("questions.answer", { number: index + 1 })}
            aria-invalid={isMissing && !option.trim()}
            value={option}
            onChange={({ target }) => write(index, target.value)}
            className={controlClass}
          />
          {options.length > 2 && (
            <IconButton
              label={t("fields.takeOut", { item: option || String(index + 1) })}
              onClick={() => {
                const [one = "", ...others] = options.toSpliced(index, 1);
                onChange([one, ...others]);
              }}
            >
              <X aria-hidden />
            </IconButton>
          )}
        </div>
      ))}
      {isMissing && <p className="text-danger text-sm">{t("questions.twoAnswers")}</p>}
      <div>
        <Button icon={<Plus aria-hidden />} onClick={() => onChange([first, ...rest, ""])}>
          {t("questions.addAnswer")}
        </Button>
      </div>
    </fieldset>
  );
}
