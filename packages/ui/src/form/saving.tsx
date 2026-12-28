import { useShortcut } from "@ui-sdk/react/shortcuts";
import { toast } from "@ui-sdk/react/toast";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { DoAction, NeedsPerson, Question } from "../actions/action.ts";
import { Button, SubmitButton } from "../actions/button.tsx";
import { askAndRun, askToLeave } from "../actions/question.tsx";
import { useUi } from "../app/context.ts";
import { inBackground } from "../app/in-background.ts";
import { useNoticesAbove } from "../app/use-notices-above.ts";
import { useEnter } from "./use-enter.ts";
import type { FormHandle } from "./use-form.ts";

interface SavingScope {
  readonly report: (form: FormHandle) => void;
  readonly forget: (id: string) => void;
  readonly saveAll: () => void;
}

const SavingContext = createContext<SavingScope | null>(null);

/** The page around a form, which stores it. */
export function useSaving() {
  const saving = use(SavingContext);
  if (!saving) throw new Error("Nothing saves this Form. Put it in a Page, or use FormDialog.");
  return saving;
}

/** How a page saves its forms. A page without this saves them too. */
export interface SavingOptions {
  /** What the button does, if that is more than saving, such as "Publish" or "Send 12 emails". */
  submit?: string | undefined;
  /** Says that everything is stored, such as "Product saved". */
  done?: string;
  /** What happens then, if somebody couldn't know, such as "Meera is asked to publish it." */
  note?: string | undefined;
  /** For something new, which can be saved before anybody changed anything. */
  isNew?: boolean;
  /** For a page whose changes everybody sees at once. */
  needsPerson?: NeedsPerson;
  /** Is asked once the forms have no mistakes, for what nobody can take back. */
  asks?: Question | undefined;
  /**
   * For what is stored while somebody types and counts for others when they press the button. They
   * can leave at any time. "Discard" is there if it says what that does, and `also` for a part that
   * somebody can store without the rest.
   */
  kept?:
    | { readonly discard?: DoAction | undefined; readonly also?: DoAction | undefined }
    | undefined;
  /** Runs when all of it is stored, such as to go to the page of what is new. */
  onSaved?: () => void;
  /**
   * For the app's router, which calls `ask` before somebody leaves, as long as there is one. If they
   * agree, what they typed is gone, also when they stay on a page with the same address.
   */
  onHasChanges?: (ask: (() => Promise<boolean>) | null) => void;
}

/**
 * One button for everything in a page, however many forms it has and wherever they stand. `Page` has
 * it, so that no form can stand outside of it. It shows the mistakes of all of them before it
 * sends anything. Then it sends them in their order, and stops at the first that is refused.
 */
export function Saving({
  submit,
  note,
  done,
  isNew = false,
  needsPerson,
  asks,
  kept,
  onSaved,
  onHasChanges,
  children,
}: SavingOptions & { children: ReactNode }) {
  const { texts } = useUi();
  const [forms, setForms] = useState<ReadonlyMap<string, FormHandle>>(new Map());
  const bar = useRef<HTMLFormElement>(null);
  const { watch } = useEnter();
  const noticesAbove = useNoticesAbove();
  const holdBar = useCallback(
    (form: HTMLFormElement | null) => {
      bar.current = form;
      const stops = [watch(form), noticesAbove(form)];
      return () => {
        for (const stop of stops) stop?.();
      };
    },
    [watch, noticesAbove],
  );
  const all = useMemo(() => [...forms.values()], [forms]);
  const hasChanges = all.some((form) => form.hasChanges);
  // Also between two forms, when neither of them is being sent.
  const [isBusy, setIsBusy] = useState(false);
  const isReceiving = all.some((form) => form.isReceiving);
  const problem = all.find((form) => form.problem !== undefined)?.problem;

  const report = useCallback(
    (form: FormHandle) => setForms((now) => new Map(now).set(form.id, form)),
    [],
  );
  const forget = useCallback(
    (id: string) => setForms((now) => new Map([...now].filter(([other]) => other !== id))),
    [],
  );
  // The bar goes when nothing waits any more, and the focus must not go with it.
  const goBackToForm = useCallback(() => {
    if (bar.current?.contains(document.activeElement)) {
      document.getElementById(all[0]?.id ?? "")?.focus();
    }
  }, [all]);
  const saveAll = useCallback(() => {
    const waiting = all.filter((form) => isNew || form.hasChanges);
    if (!waiting.length || isBusy || isReceiving) return;
    if (waiting.map((form) => form.check()).includes(false)) return;
    const send = async () => {
      setIsBusy(true);
      try {
        for (const form of waiting) if (!(await form.send())) return;
      } finally {
        setIsBusy(false);
      }
      toast.success(done ?? texts.form.saved);
      goBackToForm();
      onSaved?.();
    };
    inBackground(asks ? askAndRun(asks, send) : send());
  }, [all, isNew, isBusy, isReceiving, asks, done, texts, onSaved, goBackToForm]);

  // What publishes, sends or moves money needs a press on its button, and not only a key.
  const isSerious = needsPerson !== undefined;
  const saveFromField = useCallback(() => {
    if (!isSerious) saveAll();
    else bar.current?.querySelector<HTMLElement>("[type=submit]")?.focus();
  }, [isSerious, saveAll]);

  function saveFromKeyboard() {
    // A field for a date reads what somebody typed when they leave it.
    const { activeElement } = document;
    if (activeElement instanceof HTMLElement) {
      activeElement.blur();
      activeElement.focus();
    }
    setTimeout(saveFromField);
  }

  const hasBar = hasChanges || (isNew && all.length > 0);
  useShortcut(hasBar ? "mod+s" : null, saveFromKeyboard, { allowInInput: true });
  const canGetLost = hasChanges && !kept;
  const latest = useRef(all);
  useEffect(() => {
    latest.current = all;
  }, [all]);
  useEffect(() => {
    onHasChanges?.(
      canGetLost
        ? async () => {
            const agrees = await askToLeave();
            if (agrees) for (const form of latest.current) form.discard();
            return agrees;
          }
        : null,
    );
  }, [onHasChanges, canGetLost]);
  useEffect(() => {
    if (!canGetLost) return undefined;
    const stay = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", stay);
    return () => removeEventListener("beforeunload", stay);
  }, [canGetLost]);

  const scope = useMemo(
    () => ({ report, forget, saveAll: saveFromField }),
    [report, forget, saveFromField],
  );
  return (
    <SavingContext value={scope}>
      {children}
      {hasBar && (
        <form
          ref={holdBar}
          aria-label={texts.form.saveBar}
          data-save-bar
          className="bg-background border-border rounded-panel shadow-ui sticky bottom-3 z-10 my-4 flex flex-wrap items-center justify-end gap-2 border p-2.5 ps-4"
          onSubmit={(event) => {
            event.preventDefault();
            saveAll();
          }}
        >
          <p
            role={problem === undefined ? "status" : "alert"}
            className={problem === undefined ? "me-auto" : "text-destructive me-auto"}
          >
            {problem ?? needsPerson?.consequence ?? note ?? (hasChanges && texts.form.hasChanges)}
          </p>
          {kept?.discard && <Button {...kept.discard} isDisabled={isBusy} />}
          {kept?.also && <Button {...kept.also} isDisabled={isBusy} />}
          {hasChanges && !kept && (
            <Button
              label={texts.form.discard}
              isDisabled={isBusy}
              onAction={() => {
                for (const form of all) form.discard();
                goBackToForm();
              }}
            />
          )}
          <SubmitButton
            label={submit ?? texts.form.save}
            isBusy={isBusy || isReceiving}
            needsPerson={needsPerson}
          />
        </form>
      )}
    </SavingContext>
  );
}
