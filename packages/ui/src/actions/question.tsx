import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  createAlertDialogController,
} from "@ui-sdk/react/alert-dialog";
import { toast } from "@ui-sdk/react/toast";
import { useState } from "react";

import { useUi, type UiSettings } from "../app/context.ts";
import { inBackground } from "../app/in-background.ts";
import { toError } from "../app/to-error.ts";
import { isDestructive, type DoAction, type NeedsPerson, type Question } from "./action.ts";

/** A question that an agent may answer too, such as whether to leave a page. */
type PlainQuestion = Omit<Question, "kind">;

interface Asked extends PlainQuestion {
  readonly kind?: NeedsPerson["kind"];
  readonly run?: () => void | Promise<void>;
}

const controller = createAlertDialogController<Asked>();

/** Whether somebody agrees. */
export async function ask(question: PlainQuestion) {
  const { returnValue } = await controller.open({ payload: question });
  return returnValue === "confirm";
}

/** Asks, runs it if somebody agrees, and ends when the question has gone. */
export async function askAndRun(asks: Question, run: DoAction["onAction"]) {
  await controller.open({ payload: { ...asks, run } });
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
}

/** Shows the questions of the whole app. `UiProvider` has it. */
export function Questions() {
  const { texts, explain } = useUi();
  const [problem, setProblem] = useState<string>();

  async function agree({ run }: Asked) {
    setProblem(undefined);
    try {
      await run?.();
    } catch (thrown) {
      const error = toError(thrown);
      setProblem(explain(error));
      // Keeps the question open, so that somebody can try again.
      throw error;
    }
  }

  return (
    <AlertDialog
      controller={controller}
      pendingAnnouncement={texts.working}
      onOpenChange={() => setProblem(undefined)}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent<Asked>>
        {({ payload }) =>
          payload && (
            <>
              <div className="grid gap-2">
                <AlertDialogTitle>{payload.question}</AlertDialogTitle>
                <AlertDialogDescription>{payload.consequence}</AlertDialogDescription>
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
                  data-variant={isDestructive(payload.kind) ? "destructive" : "solid"}
                  data-agent-confirm={payload.kind && payload.consequence}
                  action={() => agree(payload)}
                >
                  {payload.confirm}
                </AlertDialogClose>
              </div>
            </>
          )
        }
      </AlertDialogContent>
    </AlertDialog>
  );
}
