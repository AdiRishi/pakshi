import type { ReorderMessage, TransferMessage } from "@ui-sdk/core";
import type { ListAnnouncement } from "@ui-sdk/core/select";

import type { WeekMessage } from "../calendar/week-spans.ts";

const write = (count: number) => count.toLocaleString("en");
const inEnglish = new Intl.ListFormat("en");
/** A few names, and how many more there are. */
const some = (names: readonly string[]) =>
  inEnglish.format(
    names.length > 3 ? [...names.slice(0, 2), `${write(names.length - 2)} others`] : names,
  );

/**
 * Every word that the components say themselves. Another language has the same names, so TypeScript
 * finds what is missing in it.
 */
export const english = {
  working: "Working",
  loading: "Loading",
  cancel: "Cancel",
  close: "Close",
  tryAgain: "Try again",
  failed: "This didn't load",
  copied: "Copied",
  messages: "Messages",
  moreActions: "More actions",
  leave: {
    question: "Leave without saving?",
    consequence: "What you typed here will be lost.",
    confirm: "Leave",
  },
  /** What a screen reader hears after a search in a list. */
  results: (change: ListAnnouncement) => {
    if (change.type === "removed") return `${change.label} removed`;
    if (change.loading) return "Searching";
    if (change.count === 0) return "Nothing found";
    return change.count === 1 ? "1 result" : `${write(change.count)} results`;
  },
  shell: { menu: "Menu", skip: "Skip to the content" },
  editor: {
    preview: "Preview",
    hidePreview: "Hide preview",
    write: "Write",
    divider: "Width of the fields",
  },
  palette: {
    open: "Find",
    search: "Find anything by its name or number",
    failed: (parts: string) => `Pakshi couldn't look in ${parts}. Try again in a moment.`,
  },
  form: {
    putIn: "Insert",
    putInto: (field: string) => `Insert into ${field}`,
    missing: "This is needed.",
    choose: "Choose",
    save: "Save",
    saved: "Saved",
    saveBar: "Save this page",
    discard: "Discard",
    hasChanges: "You have changes that aren't saved.",
    changedByOthers: "The saved value changed. Save to keep your edit.",
    takeTheirs: "Use saved value",
    showPassword: "Show the password",
    more: (label: string) => `${label}: one more`,
    less: (label: string) => `${label}: one less`,
    notNumber: (example: string) =>
      `Write a number with nothing between the thousands, such as ${example}.`,
    wholeNumber: "Write a whole number.",
    tooPrecise: (most: number) => `At most ${most} ${most === 1 ? "decimal" : "decimals"}.`,
    atLeast: (value: string) => `At least ${value}.`,
    atMost: (value: string) => `At most ${value}.`,
    tooLong: (extra: number) =>
      `This is ${write(extra)} ${extra === 1 ? "character" : "characters"} too long.`,
  },
  date: {
    calendar: "Calendar",
    choose: (label: string) => `Choose in a calendar: ${label}`,
    previousMonth: "Previous month",
    nextMonth: "Next month",
    from: (label: string) => `${label}: first day`,
    until: (label: string) => `${label}: last day`,
    dayOf: (label: string) => `${label}: day`,
    timeOf: (label: string) => `${label}: time`,
    unreadable: "This isn't a day that you can choose.",
    timeMissing: "Add a time.",
    skipped: "The clocks skip this time. Choose another time.",
    offset: (label: string) => `${label}: UTC offset`,
    dayMissing: "Add a day.",
    /** What a screen reader says for a part of a time that has no number yet. */
    empty: "Empty",
  },
  phone: {
    country: "Country code",
    unreadable: "This number is too short or too long for its country.",
  },
  address: {
    country: "Country",
  },
  pick: {
    search: "Search",
    open: (label: string) => `Show the list: ${label}`,
    searching: "Searching…",
    nothing: "Nothing found",
    failed: "The search didn't work. Try it again.",
    create: (text: string) => `Add “${text}”`,
    remove: (label: string) => `Remove ${label}`,
  },
  sort: {
    move: (label: string) => `Move ${label}`,
    up: "Move up",
    down: "Move down",
    first: "Move to the start",
    last: "Move to the end",
    moved: ({ type, label, position, total }: ReorderMessage) =>
      ({
        grab: `${label} picked up. Use the arrow keys to move it, and the space bar to drop it.`,
        move: `${label}, position ${position} of ${total}`,
        drop: `${label} dropped at position ${position} of ${total}`,
        cancel: `${label} is back at position ${position} of ${total}`,
      })[type],
  },
  table: {
    views: "Lists",
    saveView: "Save this list",
    saveViewHint:
      "Keeps the search, the filters, the order and the columns under a name. Your whole team sees it.",
    saveViewConfirm: "Save list",
    viewName: "Name",
    countView: "Show beside its name how many there are",
    viewSaved: "List saved",
    resetView: "Reset",
    renameView: "Name and number of this list",
    replaceView: "Save changes to this list",
    viewActions: (name: string) => `Actions for the list ${name}`,
    deleteView: "Delete this list",
    deleteViewQuestion: (name: string) => `Delete the list “${name}”?`,
    deleteViewConsequence: "It goes for everyone who uses it. What is in it stays.",
    deleteViewConfirm: "Delete it",
    filter: "Filter",
    all: "All",
    otherDays: "Other days…",
    choiceOf: (list: string) => `${list}: which one`,
    removeFilter: (filter: string) => `Remove the filter ${filter}`,
    from: (label: string) => `${label} from`,
    to: (label: string) => `${label} up to`,
    atLeast: (value: string) => `from ${value}`,
    atMost: (value: string) => `up to ${value}`,
    sortBy: "Sort by",
    direction: "Direction",
    ascending: "Smallest or earliest first",
    descending: "Largest or latest first",
    columns: "Columns",
    hiddenColumns: "Hidden",
    select: (name: string) => `Select ${name}`,
    selectPage: "Select all on this page",
    selectedRows: "Selected rows",
    selected: (count: number) => `${write(count)} selected`,
    selectMatching: (count: number) => `Select all ${write(count)}`,
    toActions: "Go to what you can do with them",
    atMostAtOnce: (most: number) =>
      `${write(most)} at once are the most. Narrow the list with a filter.`,
    clearSelection: "Clear",
    actionsFor: (name: string) => `Actions for ${name}`,
    count: (shown: number, total: number) =>
      shown === total ? write(total) : `${write(shown)} of ${write(total)}`,
    pages: (label: string) => `Pages of ${label}`,
    previousPage: "Previous",
    nextPage: "Next",
    nothingFound: "Nothing found",
    nothingFoundHint: "Nothing fits this search and these filters.",
    showAll: "Show everything",
  },
  board: {
    hint: "Card that you can move. Press the space bar to pick it up, and Enter to open it.",
    moved: ({ type, label, list, position, total }: TransferMessage) =>
      ({
        grab: `${label} picked up. Use the arrow keys to move it, and the space bar to drop it.`,
        move: `${label}, ${list}, position ${position} of ${total}`,
        drop: `${label} dropped in ${list}, position ${position} of ${total}`,
        cancel: `${label} is back in ${list}`,
      })[type],
  },
  calendar: {
    show: "Show",
    week: "Week",
    month: "Month",
    today: "Today",
    previous: { week: "Previous week", month: "Previous month" },
    next: { week: "Next week", month: "Next month" },
    add: "Add",
    newEvent: "New",
    nothing: "Nothing planned",
    goesOn: "goes on",
    more: (count: number) => `${write(count)} more`,
    between: (start: string, end: string) => `${start} to ${end}`,
    hint: "Event that you can move. Press the space bar to pick it up, and Enter to open it.",
    overDays: "Over several days",
    moved: ({ type, label }: WeekMessage) =>
      ({
        grab: `${label} picked up. Use the arrow keys to move it, the space bar to drop it, and Escape to put it back.`,
        move: label,
        drop: `Moved: ${label}`,
        cancel: `Back in its place: ${label}`,
      })[type],
  },
  chart: {
    noData: "No data",
    keys: "Use the arrow keys to read one point after another. Show the numbers to read them as a table.",
    showTable: "Show the numbers",
    showChart: "Show the chart",
    more: "more",
    less: "less",
    same: "No change",
  },
  media: {
    choose: "Choose files",
    chooseOne: "Choose a file",
    drop: "or drop them here",
    dropOne: "or drop it here",
    library: "Choose from the library",
    search: "Search in the library",
    more: "Show more",
    focusAt: (label: string, left: number, top: number) =>
      `${label}: ${left} % from the left, ${top} % from the top. Move it with the arrow keys.`,
    pick: (count: number) => (count > 1 ? `Use ${write(count)} files` : "Use this file"),
    chosen: (count: number, most: number) => `${write(count)} of up to ${write(most)} chosen`,
    remove: (name: string) => `Remove ${name}`,
    atMost: (count: number) => `Up to ${write(count)} files.`,
    full: (names: readonly string[], most: number) =>
      `${some(names)} ${names.length === 1 ? "is one too many" : "are too many"}. Up to ${write(most)} fit here.`,
    refused: (names: readonly string[]) =>
      names.length === 1
        ? `${some(names)} is too large, or isn't a kind of file that goes here.`
        : `${some(names)} are too large, or aren't kinds of files that go here.`,
    uploading: (name: string) => `Uploading ${name}`,
    added: (count: number) => (count === 1 ? "1 file added" : `${write(count)} files added`),
  },
};

export type UiTexts = typeof english;
