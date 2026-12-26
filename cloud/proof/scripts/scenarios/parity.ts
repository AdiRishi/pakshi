import { createHmac } from "node:crypto";

import { createStaffClient } from "@repo/staff-client";

import { openHostname, prefix, query, withDomain } from "../account.ts";
import type { OpenProject } from "../project.ts";
import { foundBy, online, type Tools, until } from "./scenario.ts";

const secrets = {
  STRIPE_ACCOUNT: "acct_proof",
  STRIPE_SECRET_KEY: "sk_test_proof",
  // Without it, Pakshi would ask Stripe to make a webhook.
  STRIPE_WEBHOOK_SECRET: "whsec_proof",
  RAZORPAY_ACCOUNT: "acc_proof",
  RAZORPAY_KEY_ID: "rzp_test_proof",
  RAZORPAY_KEY_SECRET: "proof",
  RAZORPAY_WEBHOOK_SECRET: "proof",
  MIPS_MERCHANT_ID: "proof",
  MIPS_ENTITY_ID: "proof",
  MIPS_OPERATOR_ID: "proof",
  MIPS_OPERATOR_PASSWORD: "proof",
  MIPS_USERNAME: "proof",
  MIPS_PASSWORD: "proof",
  MIPS_SALT: "proof",
  MIPS_CIPHER_KEY: "proof",
  MIPS_CURRENCIES: "MUR",
};

const sign = (secret: string, text: string) =>
  createHmac("sha256", secret).update(text).digest("hex");

/** Signed like a real one. Its spaces and its accents count for the signature. */
function noticesOf(note: string) {
  const body = `{ "id":"evt_${note}",\n  "event": "none",  "payload": {}, "name": "Zoë" }\n`;
  const time = Math.floor(Date.now() / 1000);
  const mips = `crypted_callback=${encodeURIComponent(`proof+${note}/==`)}`;
  return [
    {
      provider: "stripe",
      body,
      headers: {
        "Stripe-Signature": `t=${time},v1=${sign(secrets.STRIPE_WEBHOOK_SECRET, `${time}.${body}`)}`,
      },
    },
    {
      provider: "razorpay",
      body,
      headers: { "X-Razorpay-Signature": sign(secrets.RAZORPAY_WEBHOOK_SECRET, body) },
    },
    { provider: "mips", body: mips, headers: {} },
  ];
}
type Send = (
  path: string,
  init: { readonly headers: Record<string, string>; readonly body: string },
) => Promise<number | string>;

/** The status for each provider's notice, and for the same one with another body. */
async function sendNotices(note: string, send: Send) {
  const answers: Record<string, number | string> = {};
  for (const { provider, body, headers } of noticesOf(note)) {
    const path = `/pakshi/webhooks/${provider}`;
    answers[provider] = await send(path, { headers, body });
    if (provider !== "mips")
      answers[`${provider}, changed`] = await send(path, { headers, body: `${body} ` });
  }
  return answers;
}

/** Publishes a talk with what `pakshi import` uses. */
async function importTalk({ cloud, project, passOn }: OpenProject) {
  const { url, headers } = foundBy(await cloud.openDoor(project, "import"));
  const staff = createStaffClient({
    send: (path, init) => passOn(`${url}/deploy${path}`, { ...init, headers }),
  });
  const id = "0198f000-0000-7000-8000-000000000001";
  const { languages } = await staff.call("import.open", { collection: "talks" });
  const entry = {
    id,
    languages: [
      {
        language: languages[0],
        values: {
          title: "Bees in winter",
          slug: "bees-in-winter",
          body: "The colony gathers in a tight ball around the queen. The workers shiver to keep her warm, and they eat the honey that they stored in summer.",
        },
        seo: { title: null, description: null },
        oldPaths: [],
      },
    ],
  };
  const run = crypto.randomUUID();
  const saved = await staff.call("import.save", {
    run,
    collection: "talks",
    entries: [{ source: "proof", entry }],
  });
  const published = await staff.call("import.publish", {
    run,
    collection: "talks",
    entries: [{ id, languages, publishedAt: null }],
  });
  const forBackup = foundBy(await cloud.openDoor(project, "backup"));
  const backup = await passOn(`${url}/deploy/backup`, { headers: forBackup.headers });
  return { saved, published, backup: backup.status };
}

async function openStudio({ openStudio: open }: OpenProject) {
  const page = await open("/studio/");
  const [script = ""] = /\/studio\/assets\/[^"]+\.js/u.exec(await page.text()) ?? [];
  const file = await open(script);
  return [page.status, file.status, file.headers.get("Cache-Control")];
}

/** A site with search, Studio and payments has all that it would have in its owner's account. */
export async function useEverything({ installation, editions, runtimes, open, say }: Tools) {
  const project = open("site");
  const { cloud, project: record } = project;
  const build = await project.upload(editions.selling);
  project.want(online(build, runtimes.first));
  say("Without the keys of the payment providers", (await project.measure()).outcome);
  for (const [name, value] of Object.entries(secrets))
    await cloud.setSecret(record, { name, value, reader: "runtime" });
  say("With them", await project.measure());

  say("Studio's page and one of its scripts", await openStudio(project));
  say("An import, and what a backup asks for", await importTalk(project));
  const question = encodeURIComponent("How do insects survive the cold season?");
  say(
    "A question without any word of the talk",
    await until(
      async () => (await project.open(`/try?do=search&name=${question}`)).text(),
      (found) => found.includes("Bees"),
    ),
  );
  say(
    "Notices at the project's subdomain",
    await sendNotices("subdomain", async (path, init) => {
      return (await project.open(path, { method: "POST", ...init })).status;
    }),
  );

  const hostname = `${prefix}-parity.arishi.dev`;
  await withDomain(installation, hostname, record.name, async () => {
    const isThere = await until(
      () => openHostname(hostname),
      ({ status }) => status === "200",
    );
    say("At its own domain", isThere.isRight, isThere.seconds);
    say(
      "Notices there",
      await sendNotices("domain", async (path, init) => {
        const { answer } = await until(
          () => openHostname(hostname, path, init),
          // Some of Cloudflare's servers don't know the new route yet.
          ({ status }) => /^[24]/u.test(status),
        );
        return answer.status;
      }),
    );
    const trace = await openHostname("cloudflare.com", "/cdn-cgi/trace");
    const real = {
      address: /^ip=(.+)$/mu.exec(trace.text)?.[1],
      country: /^loc=(.+)$/mu.exec(trace.text)?.[1],
    };
    const { text } = await openHostname(hostname, "/try?do=who", {
      headers: { "CF-IPCountry": "XX", "X-Real-IP": "203.0.113.9" },
    });
    const seen = JSON.parse(text);
    say("What the site knows of a visitor who says something else", {
      address: seen.address === real.address,
      country: seen.country === real.country,
      hasCf: seen.hasCf,
    });
    const url = encodeURIComponent(`https://${hostname}/try?do=who`);
    say(
      "And of a project's Worker that asks for somebody else",
      await (await project.open(`/try?do=pretend&name=${url}`)).text(),
      await openHostname(hostname, `/try?do=pretend&name=${url}`),
    );

    project.want(online(build, runtimes.second, hostname));
    say("A new Runtime, with the project's own domain", await project.measure());
    const { text: robots } = await openHostname(hostname, "/robots.txt");
    say("robots.txt names that domain", robots.includes(`https://${hostname}/`));
    project.want(online(build, runtimes.first));
    say("Back to the first Runtime, without the domain", await project.measure());
  });
  say("Studio again", await openStudio(project));
  const old = await project.openStudio("/studio/assets/first.js");
  say("The scripts of the Studio before", old.status);

  const database = `${installation.prefix}-${record.id}`;
  say(
    "The mIPS notices that the Runtime kept, as they came",
    await query(database, "SELECT body FROM payments_notices"),
  );
  say("Deleting a secret", await cloud.deleteSecret(record, "STRIPE_WEBHOOK_SECRET"));
  say("The others stay", foundBy(await cloud.listSecrets(record)).runtime.length);
}
