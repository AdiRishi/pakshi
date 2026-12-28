import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  createConfirm,
} from "@ui-sdk/react/alert-dialog";
import { toast } from "@ui-sdk/react/toast";
import { useState } from "react";

import { useUi, type UiSettings } from "../app/context.ts";
import { inBackground } from "../app/in-background.ts";
import { toError } from "../app/to-error.ts";
import { focusPageIfLost } from "../overlay/focus.ts";
import { isDestructive, type DoAction, type Question } from "./action.ts";

/** Something that needs a person, or whether to leave what somebody typed. There is no third kind. */
type Asked =
  | { readonly asks: Question; readonly run: DoAction["onAction"] }
  | { readonly asks: "leave" };

/** Questions that come at the same time wait for each other. */
const confirm = createConfirm<Asked>();

/** Whether somebody leaves a page, or closes a form, and loses what they typed there. */
export const askToLeave = () => confirm({ asks: "leave" });

/** Asks, runs it if somebody agrees, and ends when the question has gone. */
export async function askAndRun(asks: Question, run: DoAction["onAction"]) {
  await confirm({ asks, run });
}

/** Runs an action. One with a question is done when the question shows. */
export async function runAction(
  { onAction, asks }: Pick<DoAction, "onAction" | "asks">,
  explain: UiSettings["explain"],
) {
  if (asks) {
    inBackground(askAndRun(asks, onAction));
    return;
  }
  try {
    await onAction();
  } catch (thrown) {
    toast.error(explain(toError(thrown)));
  }
  // What it changed can take the button away, such as a notice that is dealt with.
  focusPageIfLost();
}

/** Shows the questions of the whole app. `UiProvider` has it. */
export function Questions() {
  const { texts } = useUi();
  const [problem, setProblem] = useState<string>();
  return (
    <AlertDialog
      controller={confirm.controller}
      pendingAnnouncement={texts.working}
      onOpenChange={() => setProblem(undefined)}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) focusPageIfLost();
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent<Asked>>
        {({ payload }) =>
          payload && <Ask asked={payload} problem={problem} onProblem={setProblem} />
        }
      </AlertDialogContent>
    </AlertDialog>
  );
}

interface AskProps {
  asked: Asked;
  problem: string | undefined;
  onProblem: (problem: string | undefined) => void;
}

function Ask({ asked, problem, onProblem }: AskProps) {
  const { texts, explain } = useUi();
  const isLeaving = asked.asks === "leave";
  const { question, consequence, confirm: agree } = isLeaving ? texts.leave : asked.asks;
  const kind = isLeaving ? undefined : asked.asks.kind;

  async function run() {
    onProblem(undefined);
    if (!("run" in asked)) return;
    try {
      await asked.run();
    } catch (thrown) {
      const error = toError(thrown);
      onProblem(explain(error));
      // Keeps the question open, so that somebody can try again.
      throw error;
    }
  }

  return (
    <>
      <div className="grid gap-2">
        <AlertDialogTitle>{question}</AlertDialogTitle>
        <AlertDialogDescription>{consequence}</AlertDialogDescription>
      </div>
      {problem !== undefined && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <AlertDialogClose>{texts.cancel}</AlertDialogClose>
        <AlertDialogClose
          value="confirm"
          data-variant={isDestructive(kind) ? "destructive" : "solid"}
          data-agent-confirm={kind && consequence}
          action={run}
        >
          {agree}
        </AlertDialogClose>
      </div>
    </>
  );
}
