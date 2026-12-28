// Copied from pakshi 0.0.0. Keep this line, because an update reads it.
/** The classes that several blocks use. Change one here, and every block follows. */
const box =
  "inline-flex min-h-9 items-center justify-center gap-2 rounded-ui border px-3 py-1.5 text-sm font-medium pointer-coarse:min-h-11 no-underline wrap-anywhere [font-family:inherit] disabled:opacity-60";
export const strong = `${box} border-solid bg-solid text-solid-foreground hover:opacity-90`;
export const quiet = `${box} border-control bg-transparent text-inherit hover:bg-muted`;
export const link = "text-inherit underline underline-offset-4 hover:no-underline";
/** A button that looks like a link. */
export const plain =
  "min-h-9 border-0 bg-transparent p-0 text-sm text-inherit underline underline-offset-4 [font-family:inherit] hover:no-underline disabled:opacity-60 pointer-coarse:min-h-11";

export const label = "mb-1 block text-sm font-medium";
export const control =
  "block min-h-9 w-full rounded-ui border border-control bg-background px-3 py-1.5 text-base pointer-coarse:min-h-11 text-inherit [font-family:inherit] aria-invalid:border-destructive";
export const mistake = "mt-1 mb-0 font-semibold text-destructive";
export const notice = "m-0 grid gap-2 rounded-ui border border-border bg-muted px-4 py-3";
