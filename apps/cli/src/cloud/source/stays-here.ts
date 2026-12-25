/** The names of files and folders that never leave this computer, whatever `.gitignore` says. */
const starts = [".dev.vars", ".env"];
const folders = ["node_modules", ".pakshi", ".cloudflare", ".wrangler", ".tanstack"];
/** It has only the names of what a site needs. */
const example = ".env.example";

/** Whether something in this path keeps it out of the source on Pakshi Cloud. */
export const staysHere = (path: string) =>
  path
    .toLowerCase()
    .split("/")
    .some(
      (name) =>
        name !== example &&
        (folders.includes(name) || starts.some((start) => name.startsWith(start))),
    );

export const whatStaysHere = [...starts.map((start) => `${start}*`), ...folders].join(", ");
