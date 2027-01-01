import { readLocal } from "@repo/definition/time";
import {
  announce,
  createSpans,
  definePrimitive,
  elements,
  keepFocus,
  stackSpans,
  type Span,
  type SpansDraft,
} from "@ui-sdk/core";

import { longPress } from "../app/long-press.ts";
import { minutesOf } from "./days.ts";

/** An event on its day, in minutes since midnight. */
export interface WeekSpan extends Span {
  readonly isFixed: boolean;
  readonly tone?: string | undefined;
}

export interface WeekMessage {
  readonly type: "grab" | "move" | "drop" | "cancel";
  readonly label: string;
}

interface WeekState {
  spans: WeekSpan[];
  /** While a pointer carries, stretches or draws one. */
  draft: SpansDraft<WeekSpan> | null;
  /** The one that somebody has picked up with the space bar. */
  carried: WeekSpan | null;
  /** Those that are put down and not stored yet. */
  placed: Readonly<Record<string, WeekSpan>>;
}

interface WeekOptions {
  days: readonly string[];
  spans: WeekSpan[];
  /** The first and the last minute that shows. */
  from: number;
  until: number;
  /** Whether somebody can change how long an event lasts. */
  canStretch: boolean;
  /** Whether the clock shows the times that an event would have there. */
  isOnClock: (span: WeekSpan) => boolean;
  /** Stores it. The event stays there until `putDown`. */
  onMove: (span: WeekSpan) => void;
  onAdd?: ((span: WeekSpan) => void) | undefined;
  labelOf: (span: WeekSpan) => string;
  message: (message: WeekMessage) => string;
}

const step = 15;

/** One that begins at 9:05 goes on beginning five minutes after a line of the grid. */
function keepMinutes(before: WeekSpan | undefined, { start, end, ...span }: WeekSpan): WeekSpan {
  const isMoved = before && end - start === before.end - before.start;
  if (!isMoved) return { ...span, start, end };
  const by = Math.round((start - before.start) / step) * step;
  return { ...span, start: before.start + by, end: before.end + by };
}

const isSame = (one: WeekSpan, other: WeekSpan) =>
  one.track === other.track && one.start === other.start && one.end === other.end;

/** The days of a week side by side, with events that somebody can carry and stretch. */
export const week = definePrimitive({
  name: "week",
  options: {
    days: "list",
    spans: "value",
    from: "number",
    until: "number",
    canStretch: "boolean",
    isOnClock: "callback",
    onMove: "callback",
    onAdd: "callback",
    labelOf: "callback",
    message: "callback",
  },
  controlled: ["spans"],
  state: ({ spans }: WeekOptions): WeekState => ({
    spans,
    draft: null,
    carried: null,
    placed: {},
  }),
  sync: ({ spans }) => ({ spans }),
  api: (context) => {
    const { store, options } = context;
    const savedOf = (id: string) => store.get().spans.find((span) => span.id === id);
    const elementOf = (id: string) => elements(context, "event").find(({ key }) => key === id)?.el;
    const canCarry = (span: WeekSpan) => !span.isFixed && !store.get().placed[span.id];
    const say = (type: WeekMessage["type"], span: WeekSpan) =>
      announce(options().message({ type, label: options().labelOf(span) }), {
        priority: "assertive",
      });
    /** Whoever moved it with the keyboard goes on from there, wherever it lands. */
    let focused: string | undefined;

    function place(span: WeekSpan) {
      const before = savedOf(span.id);
      if (!before || isSame(before, span)) return;
      store.set({ placed: { ...store.get().placed, [span.id]: span } });
      options().onMove(span);
    }

    const spans = createSpans<WeekState, WeekSpan>(context, {
      key: "spans",
      draft: "draft",
      set(next, { id, action }) {
        const span = next.find((one) => one.id === id);
        if (span && action === "draw") options().onAdd?.(span);
        else if (span) {
          const placed = keepMinutes(savedOf(id), span);
          place(placed);
          say("drop", placed);
        }
        // From here on it is in `placed`.
        return false;
      },
      axis: "y",
      min: () => options().from,
      max: () => options().until,
      step: () => step,
      size: () => 60,
      tracks: () => [...options().days],
      disabled: (span) => !canCarry(span),
      create: (span) => ({ ...span, id: "new", isFixed: false }),
      label: (span) => options().labelOf(span),
      message: ({ label }) => options().message({ type: "cancel", label }),
    });

    let stopWatching = () => {};
    context.onDestroy(() => stopWatching());
    const carry = (span: WeekSpan | null) => {
      store.set({ carried: span });
      if (span) keepFocus(() => elementOf(span.id));
      else stopWatching();
    };
    function putBack() {
      const { carried } = store.get();
      const before = carried && savedOf(carried.id);
      carry(null);
      if (!before) return;
      say("cancel", before);
      keepFocus(() => elementOf(before.id));
    }
    function pickUp(id: string) {
      const span = savedOf(id);
      const page = elementOf(id)?.ownerDocument;
      if (!span || !page || !canCarry(span)) return;
      const leave = ({ target }: FocusEvent) => {
        const isInside = target instanceof Node && elementOf(id)?.contains(target);
        if (!isInside) putBack();
      };
      page.addEventListener("focusin", leave, true);
      stopWatching = () => page.removeEventListener("focusin", leave, true);
      carry(span);
      say("grab", span);
    }
    function putDownHere(span: WeekSpan) {
      carry(null);
      focused = span.id;
      place(span);
      say("drop", span);
      keepFocus(() => elementOf(span.id));
    }
    /** Where an arrow key brings it, or nothing if that is outside of the week. */
    function steppedTo(span: WeekSpan, event: KeyboardEvent, isRtl: boolean) {
      const { days, from, until, canStretch } = options();
      const down = { ArrowDown: step, ArrowUp: -step }[event.key];
      if (down !== undefined) {
        const start = event.shiftKey ? span.start : span.start + down;
        const end = span.end + down;
        const fits = start >= from && end <= until && end - start >= step;
        return fits && (canStretch || !event.shiftKey) ? { ...span, start, end } : undefined;
      }
      const right = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (right === undefined) return undefined;
      const track = days[days.indexOf(span.track) + (isRtl ? -right : right)];
      return track === undefined ? undefined : { ...span, track };
    }

    return {
      spans,
      /** All of them as they show now. */
      shown: (state: WeekState) =>
        spans.spans(state).map((span) => {
          if (state.carried?.id === span.id) return state.carried;
          return (
            state.placed[span.id] ??
            keepMinutes(
              state.spans.find(({ id }) => id === span.id),
              span,
            )
          );
        }),
      isCarried: (state: WeekState, id: string) => state.carried?.id === id,
      keydown(event: KeyboardEvent, el: HTMLElement, id: string) {
        const { carried } = store.get();
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (carried?.id !== id) {
          if (event.key !== " " && event.key !== "Enter") return;
          event.preventDefault();
          if (event.key === " ") pickUp(id);
          else el.querySelector("a")?.click();
          return;
        }
        if (event.key === "Tab") {
          putBack();
          return;
        }
        event.preventDefault();
        if (event.key === " " || event.key === "Enter") putDownHere(carried);
        else if (event.key === "Escape") {
          event.stopPropagation();
          putBack();
        } else {
          const next = steppedTo(carried, event, getComputedStyle(el).direction === "rtl");
          if (!next) return;
          carry(next);
          say("move", next);
        }
      },
      /** It is stored, or it was refused and goes back. */
      putDown(id: string) {
        const { [id]: _, ...placed } = store.get().placed;
        store.set({ placed });
        if (focused === id) keepFocus(() => elementOf(id));
        focused = undefined;
      },
      openEvent(value: string) {
        const event = elementOf(value);
        if (!event) throw new Error(`Not in this week: ${value}`);
        event.querySelector("a")?.click();
      },
      /** For an agent, with a start such as "2026-12-29T18:30". The event stays as long as it was. */
      moveEvent(value: string, start: string) {
        const span = savedOf(value);
        const track = start.slice(0, 10);
        if (!span) throw new Error(`Not in this week: ${value}`);
        if (!readLocal(start))
          throw new Error(`Give a day and a time such as "2026-12-29T18:30", not "${start}".`);
        if (!canCarry(span)) throw new Error("This event can't be moved here. Open it instead.");
        if (!options().days.includes(track)) throw new Error(`Not in this week: ${start}`);
        const from = minutesOf(start);
        const moved = { ...span, track, start: from, end: from + span.end - span.start };
        if (!options().isOnClock(moved))
          throw new Error(
            "The clocks skip the start or the end that it would have. Choose another.",
          );
        place(moved);
      },
      canAdd: () => options().onAdd !== undefined,
      hours: () => (options().until - options().from) / 60,
      items: () =>
        options().spans.map((span) => ({ value: span.id, label: options().labelOf(span) })),
    };
  },
  slots: (slot) => ({
    root: slot<object, { spans: WeekSpan[] }>({
      role: "group",
      state: (state, { api }) => ({ spans: api.shown(state) }),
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
        const all = api.shown(state);
        const span = all.find(({ id }) => id === key);
        // Events at the same time stand beside each other.
        const lanes = stackSpans(all.filter(({ track }) => track === span?.track));
        return {
          tabindex: "0",
          ...api.spans.spanAttrs(state, key),
          "data-moving": api.isCarried(state, key) ? "" : undefined,
          "data-tone": span?.tone,
          style: span && api.spans.spanStyle(span, lanes.get(key)),
        };
      },
      on: {
        pointerdown: (event, { el, api, key }) => {
          if (el) longPress.press(event, el, () => api.spans.spanPointerdown(event, key));
        },
        keydown: (event, { el, api, key }) => {
          if (el && event.target === el) api.keydown(event, el, key);
        },
      },
      bind: (el, { api, key }) => {
        const stops = [api.spans.bindSpan(el, key), longPress.bind(el)];
        return () => {
          for (const stop of stops) stop();
        };
      },
    }),
  }),
  agent: { actions: ["openEvent", "moveEvent"], items: (api) => api.items() },
});
