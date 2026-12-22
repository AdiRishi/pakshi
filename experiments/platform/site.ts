import type { Enquiries } from "./runtime.js"

type Connection = { PAKSHI: Pick<Service<Enquiries>, "submit"> }

export function form(label: string) {
  return {
    async fetch(request, env, ctx) {
      const sdk = ctx.props?.PAKSHI ?? env.PAKSHI
      if (!sdk) throw new Error("Missing Pakshi connection")
      return Response.json({
        result: await sdk.submit(await request.text()),
        form: label,
      })
    },
  } satisfies ExportedHandler<
    Partial<Connection>,
    unknown,
    unknown,
    Partial<Connection>
  >
}
