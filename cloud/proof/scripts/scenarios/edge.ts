import { openHostname, prefix, query, withDomain } from "../account.ts";
import { online, type Tools, until } from "./scenario.ts";

/** A project's job, its emails and its workflow, and a form from another project's page. */
export async function useTheEdge({ installation, editions, runtimes, open, say }: Tools) {
  const project = open("site");
  project.want(online(await project.upload(editions.one), runtimes.first));
  await project.measure();

  const hostname = `${prefix}-own.arishi.dev`;
  const atDomain = () =>
    until(
      () => openHostname(hostname),
      ({ status }) => status === "200",
    );
  const { isRight, seconds } = await withDomain(
    installation,
    hostname,
    project.project.name,
    atDomain,
  );
  say("At a customer's own domain", isRight, seconds);

  await project.post("workflow", "a workflow");
  await Promise.all(["1", "2", "3"].map((name) => project.post("email", name)));
  const expected = ["by the clock", "a workflow, first", "a workflow, second"];
  say(
    "The clock's job and both steps of the workflow",
    await until(project.bookings, (names) => expected.every((name) => names.includes(name))),
  );

  const database = `${installation.prefix}-${project.project.id}`;
  say(
    "Of three emails, the third is above the limit of two",
    await until(
      () => query(database, "SELECT name, status, attempts, error FROM pakshi_jobs_failed"),
      (failed) =>
        failed.some(
          ({ error }) => error === "Cloudflare could not send the email (E_DAILY_LIMIT_EXCEEDED).",
        ),
    ),
  );

  const address = `https://${project.project.name}.${installation.sitesDomain}/try?do=book&name=x`;
  const forged = await project.passOn(address, {
    method: "POST",
    headers: { "Sec-Fetch-Site": "same-site" },
  });
  say("A form from another project's page", forged.status, await forged.text());
}
