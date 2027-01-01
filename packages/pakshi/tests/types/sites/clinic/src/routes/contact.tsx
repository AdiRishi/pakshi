import { createFileRoute } from "@tanstack/react-router";
import { Form } from "pakshi/react";

export const Route = createFileRoute("/contact")({ component: Contact });

function Contact() {
  return (
    <Form to="enquiries" button={<button>Send</button>} thanks="Thank you. We answer within a day.">
      {(form) => {
        // @ts-expect-error Only staff can fill in the triage group.
        form.field("triage.note");
        return (
          <>
            <input name="name" aria-label="Your name" required />
            <input name="email" type="email" aria-label="Your email" required /> {form.errors.email}
            <input {...form.field("contact.phone")} aria-label="Phone" />
            <textarea name="message" aria-label="Your question" required />
          </>
        );
      }}
    </Form>
  );
}
