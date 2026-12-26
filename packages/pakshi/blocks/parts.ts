/** The classes that several blocks use. Change one here, and every block follows. */
const box =
  "inline-flex min-h-11 items-center justify-center gap-3 rounded-lg border border-input px-4 py-2 text-base font-medium no-underline wrap-anywhere [font-family:inherit] disabled:opacity-60";
export const strong = `${box} bg-primary text-primary-foreground hover:opacity-90`;
export const quiet = `${box} bg-transparent text-inherit hover:bg-muted`;
export const link = "text-inherit underline underline-offset-4 hover:no-underline";
/** A button that looks like a link. */
export const plain =
  "min-h-11 border-0 bg-transparent p-0 text-base text-inherit underline underline-offset-4 [font-family:inherit] hover:no-underline disabled:opacity-60";

export const label = "mb-1 block font-medium";
export const control =
  "block min-h-11 w-full rounded-lg border border-input bg-transparent px-3 py-2 text-base text-inherit [font-family:inherit] aria-invalid:border-destructive";
export const mistake = "mt-1 mb-0 font-semibold text-destructive";
export const notice = "m-0 grid gap-2 rounded-lg border border-border bg-muted px-4 py-3";
