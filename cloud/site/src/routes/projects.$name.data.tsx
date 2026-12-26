import { nameOfPlace } from "@repo/definition/hosting";
import { createFileRoute, getRouteApi } from "@tanstack/react-router";

import { Code, Command, Notices } from "../components";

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
    detail:
      "The copy also works for a site in a Cloudflare account of its own. Only a lead of the team can do it.",
    command: `npx pakshi backup ../${name}-backup`,
  },
  {
    what: "Take the records back to an earlier time",
    detail:
      "Up to 30 days. Everything saved since then goes away, and you can undo it. Only a lead of the team can do it.",
    command: "npx pakshi rewind <time>",
  },
];

/** What people do with a project's data, in the folder of its code. */
function Data() {
  const { name, live, restoring, notices, rewind, visitors } = project.useLoaderData();
  if (restoring) return <Notices notices={notices} />;
  if (!live) return <Restore name={name} />;
  return (
    <>
      <Commands name={name} />
      {rewind && (
        <section className="mt-10 max-w-xl">
          <h2>The records were taken back</h2>
          <p className="mt-2 mb-3">
            Since {rewind.done}, they are as they were on {rewind.to}. This command returns to those
            from before.
          </p>
          <Command>{rewind.undo}</Command>
        </section>
      )}
      {visitors && (
        <section className="mt-10 max-w-xl">
          <h2>Where the data is</h2>
          <p className="mt-2">
            Near visitors in {nameOfPlace(visitors)}. It can’t move while the site goes on. To move
            it, make another project for the new place and restore a backup there.
          </p>
        </section>
      )}
    </>
  );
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

const Restore = ({ name }: { readonly name: string }) => (
  <section className="mt-8 max-w-xl">
    <h2>Bring a site here with its data</h2>
    <p className="mt-2">
      This project has no data yet, so it can take that of a backup. In the folder of the website
      that you have now, run these commands.
    </p>
    <ol className="mt-5 space-y-6">
      <li>
        <p className="mb-2">Make the backup.</p>
        <Command>npx pakshi backup ../site-backup</Command>
      </li>
      <li>
        <p className="mb-2">
          Choose this project. It replaces what <Code>pakshi.json</Code> says now.
        </p>
        <Command>{`echo '{ "cloud": "${name}" }' > pakshi.json`}</Command>
      </li>
      <li>
        <p className="mb-2">Put the site online with the data of the backup.</p>
        <Command>npx pakshi restore ../site-backup</Command>
      </li>
    </ol>
    <p className="text-muted mt-3">Only a lead of the team can do it.</p>
  </section>
);
