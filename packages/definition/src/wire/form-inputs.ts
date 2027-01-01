/** What Pakshi adds to the inputs of the site. */
export const formInputs = {
  turnstile: "pakshi.turnstile",
  /** The revision of the staff questions shown in `<Form>`. */
  questions: "pakshi.question-revision",
  /** Nobody sees it, so only a program writes something in it. */
  trap: "pakshi.website",
  /** Milliseconds since 1970 when the server made the page. */
  opened: "pakshi.opened",
  /** Milliseconds that the page was open, which only a browser with JavaScript can say. */
  waited: "pakshi.waited",
};

/** Milliseconds. Nobody reads and fills in a form in less. */
export const leastTimeOpen = 2000;

/** The `id` of a form in its page, and of the thanks in its place, so that a browser can go there. */
export const formAnchor = (form: string) => `form-${form}`;
