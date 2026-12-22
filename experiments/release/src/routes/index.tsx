import { createFileRoute } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"

const courseTitle = createServerFn().handler(async () => {
  const { env } = await import("cloudflare:workers")
  const response = await env.PAKSHI.fetch("https://pakshi.internal/course")
  return response.text()
})

export const Route = createFileRoute("/")({
  loader: () => courseTitle(),
  component: Catalogue,
})

function Catalogue() {
  const title = Route.useLoaderData()
  return (
    <main>
      <h1>{import.meta.env.VITE_CATALOGUE_HEADING ?? "Abhyas courses"}</h1>
      <p>{title}</p>
    </main>
  )
}
