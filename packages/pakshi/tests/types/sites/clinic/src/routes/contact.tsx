import { createFileRoute } from "@tanstack/react-router";
import { Form } from "pakshi/react";

export const Route = createFileRoute("/contact")({ component: Contact });

function Contact() {
  return (
    <Form
      to="enquiries"
      button={<button>Send</button>}
      thanks={<p>Thank you. We answer within a day.</p>}
    >
      {({ errors }) => (
        <>
          <input name="name" aria-label="Your name" required />
          <input name="email" type="email" aria-label="Your email" required /> {errors.email}
          <textarea name="message" aria-label="Your question" required />
        </>
      )}
    </Form>
  );
}
