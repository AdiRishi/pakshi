import { createRequire } from "node:module";
import { BoundSocket } from "node:net";
import { dirname, resolve } from "node:path";

import { createServer } from "vite";

import { localStudio, seedExample } from "./seed.ts";

function freePort() {
  using socket = new BoundSocket();
  return socket.address().port;
}

const name = process.argv[2];
// TanStack reads the browser module through its real path outside this copy.
const sdk = dirname(createRequire(resolve("package.json")).resolve("pakshi/browser"));
const server = await createServer({
  clearScreen: false,
  server: { port: freePort(), fs: { allow: [process.cwd(), sdk] } },
});
try {
  await server.listen();
  const address = server.resolvedUrls?.local[0];
  if (!address) throw new Error("Vite didn't report the visitor address.");
  const site = new URL(address).origin;
  const studio = await localStudio();
  const { title, steps } =
    name === "starter"
      ? {
          title: "Pakshi starter",
          steps: [
            "Open the site to see the welcome message.",
            "Change the home page headline in Studio and publish it.",
            "Reload the site to see your change.",
          ],
        }
      : await seedExample({ site, studio });
  const showGuide = () =>
    console.log(`
${title}

  Visitor      ${site}
  Studio       ${studio} (owner)
  Test inbox   Read emails in this terminal. Payments are simulated.

Try it

${steps.map((step, i) => `  ${i + 1}. ${step}`).join("\n")}

${process.stdin.isTTY ? "Press Enter to show these steps again. " : ""}Press Ctrl+C to stop.
Run pnpm example ${name} again to reset.
`);
  showGuide();
  if (process.stdin.isTTY) process.stdin.on("data", showGuide);
} catch (error) {
  await server.close();
  console.error(`Could not start ${name}.\n`, error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
