import { createFileRoute, getRouteApi } from "@tanstack/react-router";

import { Code, Command } from "../components";

export const Route = createFileRoute("/projects/$name/data")({ component: Data });

const project = getRouteApi("/projects/$name");

const commandsFor = (name: string) => [
  {
    what: "Bring in content or a spreadsheet",
    detail: "From a folder on your computer into one collection.",
    command: "npx pakshi import <collection> <folder>",
  },
  {
    what: "Try the site with an account",
    detail: "You get a link that signs you in without a code.",
    command: "npx pakshi sign-in <email>",
  },
  {
    what: "Copy all records and files",
    detail: "The copy also works for a site in a Cloudflare account of its own.",
    command: `npx pakshi backup ../${name}-backup`,
  },
  {
    what: "Take the records back to an earlier time",
    detail: "Up to 30 days. Everything saved since then goes away. Only an admin can do it.",
    command: "npx pakshi rewind <time>",
  },
];

/** What people do with a project's data, in the folder of its code. */
function Data() {
  const { name, live } = project.useLoaderData();
  return live ? <Commands name={name} /> : <Restore />;
}

const Commands = ({ name }: { readonly name: string }) => (
  <section className="mt-8">
    <h2>Work with its data</h2>
    <p className="text-muted mt-1">In a terminal, in the folder of the website.</p>
    <dl className="border-line divide-line mt-4 divide-y border-y">
      {commandsFor(name).map(({ what, detail, command }) => (
        <div key={command} className="py-4 sm:flex sm:items-baseline sm:justify-between sm:gap-8">
          <dt>
            <span className="block font-semibold">{what}</span>
            <span className="text-muted block">{detail}</span>
          </dt>
          <dd className="mt-2 sm:mt-0 sm:whitespace-nowrap">
            <Code>{command}</Code>
          </dd>
        </div>
      ))}
    </dl>
  </section>
);

const Restore = () => (
  <section className="mt-8 max-w-xl">
    <h2>Bring a site here with its data</h2>
    <p className="mt-2">
      This project has no data yet, so it can take that of a backup. In the folder of the website
      that you have now, make one with <Code>npx pakshi backup ../site-backup</Code>. Then write
      this project into its <Code>pakshi.json</Code>, and run this instead of the first deployment:
    </p>
    <div className="mt-4 max-w-md">
      <Command>npx pakshi restore ../site-backup</Command>
    </div>
    <p className="text-muted mt-3">Only an admin can do it.</p>
  </section>
);
