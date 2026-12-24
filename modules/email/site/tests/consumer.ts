import { email } from "@pakshi/email";
import { defineSite, schedule } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

const config = defineSite({ modules: { email: email() } }, [
  schedule({
    name: "morning-summary",
    cron: "0 7 * * *",
    timezone: "Europe/London",
    run: ({ site }) =>
      site.email.send({ to: "desk@clinic.example", subject: "Today", text: "Four visits." }),
  }),
]);

export async function confirm(binding: RuntimeBinding, patient: string) {
  const site = createClient(config, { PAKSHI: binding });
  await site.email.send({
    to: [patient, "desk@clinic.example"],
    replyTo: "desk@clinic.example",
    subject: "Your visit is confirmed",
    text: "See you on Monday at 10:00.",
    html: "<p>See you on <b>Monday at 10:00</b>.</p>",
  });
  // @ts-expect-error The operator chooses the sender on the host.
  await site.email.send({ from: patient, to: patient, subject: "Hello", text: "Hello" });
}
