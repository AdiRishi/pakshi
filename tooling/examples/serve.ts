import { BoundSocket } from "node:net";

import { createServer } from "vite";

import { localStudio, seedExample } from "./seed.ts";

function freePort() {
  using socket = new BoundSocket();
  return socket.address().port;
}

const name = process.argv[2];
const server = await createServer({ clearScreen: false, server: { port: freePort() } });
try {
  await server.listen();
  const site = `http://localhost:${server.config.server.port}`;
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
  console.log(`
${title}

  Visitor      ${site}
  Studio       ${studio}
  Test inbox   Read emails in this terminal. Payments are simulated.

Try it

${steps.map((step, i) => `  ${i + 1}. ${step}`).join("\n")}

Press Ctrl+C to stop. Run pnpm example ${name} again to reset.
`);
} catch (error) {
  await server.close();
  console.error(
    `Could not start ${name}.
`,
    error instanceof Error ? error.message : error,
  );
  process.exitCode = 1;
}
