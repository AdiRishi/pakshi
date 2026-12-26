import type { StaffRefusal } from "@repo/staff-client";
import { FormDialog, TextField, useForm } from "@repo/ui";
import { useEffect, useState } from "react";

import { answerForCode } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { words as signInWords } from "../sign-in/words.ts";
import { words } from "./words.ts";

interface Question {
  readonly refusal: StaffRefusal;
  readonly answer: (code: string | null) => void;
}

/** Asks for the code of the authenticator app whenever the Runtime wants one, over any page. */
export function CodeQuestion() {
  const [question, setQuestion] = useState<Question>();
  useEffect(
    () => answerForCode((refusal) => new Promise((answer) => setQuestion({ refusal, answer }))),
    [],
  );
  if (!question) return null;
  return (
    <CodeDialog
      key={question.refusal.message}
      refusal={question.refusal}
      onAnswer={(code) => {
        setQuestion(undefined);
        question.answer(code);
      }}
    />
  );
}

function CodeDialog({
  refusal,
  onAnswer,
}: {
  refusal: StaffRefusal;
  onAnswer: (code: string | null) => void;
}) {
  const text = useWords(words);
  const { codeHint } = useWords(signInWords);
  const form = useForm({
    saved: { code: "" },
    required: ["code"],
    save: async ({ code }) => onAnswer(code),
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onAnswer(null);
      }}
      form={form}
      title={text.askCode}
      description={refusal.message}
      submit={text.goOn}
    >
      <TextField
        label={text.code}
        hint={codeHint}
        autoComplete="one-time-code"
        {...form.field("code")}
      />
    </FormDialog>
  );
}
