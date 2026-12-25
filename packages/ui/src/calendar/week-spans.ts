import {
  createChange,
  createSpans,
  definePrimitive,
  elements,
  stackSpans,
  type Span,
  type SpansDraft,
  type SpansMessage,
} from "@ui-sdk/core";

import { minutesOf } from "./days.ts";

/** An event on its day, in minutes since midnight. */
export interface WeekSpan extends Span {
  readonly isFixed: boolean;
  readonly tone?: string | undefined;
}

export interface SpanChange {
  readonly action: "add" | "move";
  readonly id: string;
  readonly track: string;
  readonly start: number;
  readonly end: number;
}

interface WeekState {
  spans: WeekSpan[];
  draft: SpansDraft<WeekSpan> | null;
}

interface WeekOptions {
  days: readonly string[];
  spans: WeekSpan[];
  /** The first and the last minute that shows. */
  from: number;
  until: number;
  canAdd: boolean;
  /** Says whether the event may stay there until it is stored. */
  onChange: (change: SpanChange) => boolean;
  labelOf: (span: WeekSpan) => string;
  message: (message: SpansMessage) => string;
}

/** The days of a week side by side, with events that somebody can carry and stretch. */
export const week = definePrimitive({
  name: "week",
  options: {
    days: "list",
    spans: "value",
    from: "number",
    until: "number",
    canAdd: "boolean",
    onChange: "callback",
    labelOf: "callback",
    message: "callback",
  },
  controlled: ["spans"],
  state: ({ spans }: WeekOptions): WeekState => ({ spans, draft: null }),
  sync: ({ spans }) => ({ spans }),
  api: (context) => {
    const change = createChange(context);
    const spans = createSpans<WeekState, WeekSpan>(context, {
      key: "spans",
      draft: "draft",
      set(next, { reason, event, id, action }) {
        const span = next.find((one) => one.id === id);
        // Somebody deletes an event on its own page, where they are asked first.
        if (!span || action === "delete") return false;
        const { track, start, end } = span;
        const stays = context
          .options()
          .onChange({ action: action === "draw" ? "add" : "move", id, track, start, end });
        return action !== "draw" && stays && change("spans", next, { reason, event });
      },
      axis: "y",
      min: () => context.options().from,
      max: () => context.options().until,
      step: () => 15,
      size: () => 60,
      tracks: () => [...context.options().days],
      disabled: ({ isFixed }) => isFixed,
      create: (span) => ({ ...span, id: "new", isFixed: false }),
      label: (span) => context.options().labelOf(span),
      message: (message) => context.options().message(message),
    });
    return {
      spans,
      openEvent(value: string) {
        const event = elements(context, "event").find(({ key }) => key === value);
        if (!event) throw new Error(`Not in this week: ${value}`);
        event.el.querySelector("a")?.click();
      },
      /** For an agent, with a start such as "2026-12-29T18:30". The event stays as long as it was. */
      moveEvent(value: string, start: string) {
        const span = context.options().spans.find(({ id }) => id === value);
        const track = start.slice(0, 10);
        if (!span) throw new Error(`Not in this week: ${value}`);
        if (span.isFixed) throw new Error("This event can't be moved here. Open it instead.");
        if (!context.options().days.includes(track)) throw new Error(`Not in this week: ${start}`);
        const from = minutesOf(start);
        return spans.update(value, { track, start: from, end: from + span.end - span.start });
      },
      canAdd: () => context.options().canAdd,
      hours: () => (context.options().until - context.options().from) / 60,
      items: () =>
        context.options().spans.map((span) => ({
          value: span.id,
          label: context.options().labelOf(span),
        })),
    };
  },
  slots: (slot) => ({
    root: slot<object, { spans: WeekSpan[] }>({
      role: "group",
      state: (state, { api }) => ({ spans: api.spans.spans(state) }),
      attrs: (_, { api }) => ({ style: `--hours:${api.hours()}` }),
    }),
    day: slot<{ value: string }>({
      role: "list",
      props: { value: "string" },
      on: {
        pointerdown: (event, { api, key }) => {
          if (api.canAdd()) api.spans.trackPointerdown(event, key);
        },
      },
      bind: (el, { api, key }) => api.spans.bindTrack(el, key),
    }),
    event: slot<{ value: string }>({
      role: "listitem",
      props: { value: "string" },
      attrs: (state, { api, key }) => {
        const all = api.spans.spans(state);
        const span = all.find(({ id }) => id === key);
        // Events at the same time stand beside each other.
        const lanes = stackSpans(all.filter(({ track }) => track === span?.track));
        return {
          tabindex: "0",
          ...api.spans.spanAttrs(state, key),
          "data-tone": span?.tone,
          style: span && api.spans.spanStyle(span, lanes.get(key)),
        };
      },
      on: {
        pointerdown: (event, { api, key }) => api.spans.spanPointerdown(event, key),
        keydown: (event, { el, api, key }) => {
          if (event.key === "Enter" && event.target === el) el?.querySelector("a")?.click();
          else api.spans.keydown(event, key);
        },
      },
      bind: (el, { api, key }) => api.spans.bindSpan(el, key),
    }),
  }),
  agent: { actions: ["openEvent", "moveEvent"], items: (api) => api.items() },
});
