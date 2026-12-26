import type { Terminal } from "@repo/local";

const time = () => new Date().toLocaleTimeString();
const say =
  (write: (line: string) => void): Terminal["info"] =>
  (line, { timestamp = false } = {}) =>
    write(timestamp ? `${time()} ${line}` : line);

/** Everything goes to standard error, as what a person reads during a command does. */
export const terminal: Terminal = {
  info: say(console.error),
  warn: say(console.error),
  error: say(console.error),
};
