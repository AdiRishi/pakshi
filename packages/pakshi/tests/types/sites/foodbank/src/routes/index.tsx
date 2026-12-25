import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { listReferrals, refer } from "../referrals";

export const Route = createFileRoute("/")({ loader: () => listReferrals(), component: Referrals });

const text = z.string();

function Referrals() {
  const { school, referrals } = Route.useLoaderData();
  const router = useRouter();
  const sendReferral = useServerFn(refer);
  async function send(form: FormData) {
    await sendReferral({
      data: {
        family: text.parse(form.get("family")),
        people: Number(form.get("people")),
        needs: text.parse(form.get("needs")) || null,
      },
    });
    await router.invalidate();
  }
  return (
    <main>
      <h1>{school}</h1>
      <form action={send}>
        <input name="family" aria-label="Family name" required />
        <input name="people" aria-label="People" type="number" min={1} max={20} required />
        <textarea name="needs" aria-label="Allergies and other needs" />
        <button>Refer this family</button>
      </form>
      <ul>
        {referrals.map(({ id, family, status, createdAt }) => (
          <li key={id}>
            {family}: {status}, sent on {createdAt.toLocaleDateString("en-GB")}
          </li>
        ))}
      </ul>
    </main>
  );
}
