import { createFileRoute } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";
import { useState } from "react";

import { askForVisit } from "../school";

export const Route = createFileRoute("/visit")({ component: Visit });

function Visit() {
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const days = [first, second].filter(Boolean).map((day) => ({ day }));
  return (
    <main>
      <h1>Visit our school</h1>
      <ActionForm action={askForVisit} values={{ days }} thanks="We'll write to you soon.">
        {(form) => (
          <>
            <label>
              Family <input {...form.field("family")} />
            </label>
            <label>
              Email <input {...form.field("email")} />
            </label>
            <label>
              Children <input {...form.field("children")} />
            </label>
            <label>
              A day{" "}
              <input
                type="date"
                required
                value={first}
                onChange={({ target }) => setFirst(target.value)}
              />
            </label>
            <label>
              Another day{" "}
              <input
                type="date"
                value={second}
                onChange={({ target }) => setSecond(target.value)}
              />
            </label>
            <button disabled={form.pending}>Ask for a visit</button>
          </>
        )}
      </ActionForm>
    </main>
  );
}
