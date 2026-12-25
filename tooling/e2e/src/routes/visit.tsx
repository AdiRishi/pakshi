import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { askForVisit } from "../school";

export const Route = createFileRoute("/visit")({ component: Visit });

function textIn(form: FormData, name: string) {
  const value = form.get(name);
  return value instanceof File || value === null ? "" : value;
}

function Visit() {
  const ask = useServerFn(askForVisit);
  const [isSent, setIsSent] = useState(false);
  async function send(form: FormData) {
    await ask({
      data: {
        family: textIn(form, "family"),
        email: textIn(form, "email"),
        children: Number(form.get("children")),
        days: form.getAll("day").map(String).filter(Boolean),
      },
    });
    setIsSent(true);
  }
  if (isSent) return <main>We'll write to you soon.</main>;
  return (
    <main>
      <h1>Visit our school</h1>
      <form action={send}>
        <label>
          Family <input name="family" required />
        </label>
        <label>
          Email <input name="email" type="email" required />
        </label>
        <label>
          Children <input name="children" type="number" defaultValue={1} />
        </label>
        <label>
          A day <input name="day" type="date" required />
        </label>
        <label>
          Another day <input name="day" type="date" />
        </label>
        <button>Ask for a visit</button>
      </form>
    </main>
  );
}
