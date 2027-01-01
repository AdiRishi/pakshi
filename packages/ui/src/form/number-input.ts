import { bindRepeat, createChange, definePrimitive, type ChangeDetails } from "@ui-sdk/core";
import { stepFromKey } from "@ui-sdk/core/number";

/** What a text says: a number as plain digits such as "12.5", nothing, or why it is neither. */
export type Said =
  | { readonly value: string | null }
  | { readonly problem: "partial" | "precision" | "unreadable" };

/** How one field reads, writes and steps its number. */
export interface NumberFormat {
  /** Another one for another locale or currency, because a text means something else there. */
  readonly key: string;
  readonly read: (text: string) => Said;
  readonly write: (value: string) => string;
  /** What a program gives, which never depends on a locale. `undefined` if the field can't have it. */
  readonly take: (given: string | number) => string | undefined;
  readonly step: (value: string | null, direction: 1 | -1, isLarge: boolean) => string;
  readonly isAtBound: (value: string | null, direction: 1 | -1) => boolean;
}

interface Typed {
  readonly text: string;
  readonly key: string;
  readonly value: string | null;
  /** What was there before somebody typed. */
  readonly start: string | null;
}

interface NumberState {
  value: string | null;
  typed: Typed | null;
  key: string;
  disabled: boolean;
}

interface NumberOptions {
  value: string | null;
  onValueChange: (
    value: string | null,
    details: ChangeDetails<"input-change" | "step-key" | "step-press" | "imperative">,
  ) => void;
  format: NumberFormat;
  disabled: boolean;
}

/**
 * A number that somebody types or steps. That of ui-sdk takes "12,50" for 1,250 in English, rounds what
 * has too many decimals, and puts the last number back when it can't read one. This one keeps the text
 * and says what is wrong with it. It has the same name, so the theme draws its parts.
 */
export const numberInput = definePrimitive({
  name: "number-input",
  label: "exact-number-input",
  options: { value: "value", onValueChange: "callback", format: "value", disabled: "boolean" },
  state: ({ value, format, disabled }: NumberOptions): NumberState => ({
    value,
    typed: null,
    key: format.key,
    disabled,
  }),
  sync: ({ value, format, disabled }) => ({ value, key: format.key, disabled }),
  api: (context) => {
    const change = createChange(context);
    const format = () => context.options().format;
    /** The text that somebody typed, unless another value or format has come from outside since. */
    const own = ({ typed, value, key }: NumberState) => {
      if (!typed) return undefined;
      const said = format().read(typed.text);
      const isOwn =
        "value" in said ? said.value === value : typed.value === value && typed.key === key;
      return isOwn
        ? { ...typed, problem: "problem" in said ? said.problem : undefined }
        : undefined;
    };
    const canStep = (direction: 1 | -1) => {
      const { value, disabled } = context.store.get();
      return !disabled && !format().isAtBound(value, direction);
    };
    const step = (
      direction: 1 | -1,
      isLarge: boolean,
      details: { reason: "step-key" | "step-press"; event: Event },
    ) => {
      if (!canStep(direction)) return false;
      const { value } = context.store.get();
      context.store.set({ typed: null });
      change("value", format().step(value, direction, isLarge), details);
      return canStep(direction);
    };
    return {
      canStep,
      problemIn: (state: NumberState) => own(state)?.problem,
      textIn: (state: NumberState) =>
        own(state)?.text ?? (state.value === null ? "" : format().write(state.value)),
      type(text: string, event: Event) {
        const state = context.store.get();
        const said = format().read(text);
        const typed = own(state);
        const start = typed ? typed.start : state.value;
        // The number that its first digits made isn't what somebody meant with the whole text.
        const value =
          "value" in said ? said.value : said.problem === "partial" ? state.value : start;
        context.store.set({ typed: { text, key: state.key, value, start } });
        change("value", value, { reason: "input-change", event });
      },
      leave() {
        const state = context.store.get();
        if (own(state)?.problem === undefined) context.store.set({ typed: null });
      },
      keydown(event: KeyboardEvent) {
        if (event.ctrlKey || event.metaKey) return;
        const move = stepFromKey(event, { arrows: "vertical" });
        if (!move || "bound" in move) return;
        event.preventDefault();
        step(move.direction, move.size === "large", { reason: "step-key", event });
      },
      bindStep: (el: HTMLElement, direction: 1 | -1) =>
        bindRepeat(el, {
          disabled: () => !canStep(direction),
          onPress: ({ input, event }) => {
            if (input !== "mouse") return;
            event.preventDefault();
            context.element("control")?.focus({ preventScroll: true });
          },
          onStep: ({ event }) =>
            step(direction, "shiftKey" in event && event.shiftKey, { reason: "step-press", event }),
        }),
      /** For an agent, which sees the value as plain digits and gives a number or the same digits. */
      setValue(given: string | number | null) {
        const value = given === null || given === "" ? null : format().take(given);
        if (value === undefined) return false;
        context.store.set({ typed: null });
        return change("value", value, { reason: "imperative" });
      },
    };
  },
  slots: (slot) => ({
    root: slot<object, { problem: "partial" | "precision" | "unreadable" | undefined }>({
      state: (state, { api }) => ({ problem: api.problemIn(state) }),
    }),
    group: slot({ role: "group" }),
    control: slot({
      attrs: (state, { api }) => ({
        type: "text",
        value: api.textIn(state),
        autocomplete: "off",
        spellcheck: "false",
      }),
      on: {
        input: (event, { api, el }) => {
          if (el instanceof HTMLInputElement) api.type(el.value, event);
        },
        keydown: (event, { api }) => api.keydown(event),
        focusout: (_, { api }) => api.leave(),
      },
    }),
    decrement: slot({
      attrs: (state, { api }) => stepAttrs(state, api, -1),
      bind: (el, { api }) => api.bindStep(el, -1),
    }),
    increment: slot({
      attrs: (state, { api }) => stepAttrs(state, api, 1),
      bind: (el, { api }) => api.bindStep(el, 1),
    }),
  }),
  agent: { actions: ["setValue"] },
});

interface Steps {
  readonly canStep: (direction: 1 | -1) => boolean;
}
const stepAttrs = (_: NumberState, { canStep }: Steps, direction: 1 | -1) => ({
  type: "button",
  tabindex: "-1",
  disabled: canStep(direction) ? undefined : "",
  "data-disabled": canStep(direction) ? undefined : "",
});
