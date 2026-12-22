import { createFileRoute } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"

const formTitle = createServerFn().handler(async () => {
  const { env } = await import("cloudflare:workers")
  const response = await env.PAKSHI.fetch("https://runtime.internal/title")
  if (!response.ok) throw new Error("Form unavailable")
  return response.text()
})

export const Route = createFileRoute("/")({
  loader: () => formTitle(),
  component: Enquiry,
})

function Enquiry() {
  const title = Route.useLoaderData()
  return (
    <main>
      <h1>{title}</h1>
      <form action="/enquiries" method="post">
        <label>
          Group request
          <input name="message" required />
        </label>
        <button type="submit">Send enquiry</button>
      </form>
    </main>
  )
}
