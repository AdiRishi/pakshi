// `vitest.config.ts` reads these out of docs/extensions.mdx. The checks of the docs compile them.
declare module "guide:kitepay" {
  export const kitepay: import("@pakshi/module").PaymentProvider<"MUR" | "EUR">;
}
declare module "guide:pretend-kitepay" {
  import type { PretendCompany } from "@pakshi/module/testing";

  interface Pretend extends Required<PretendCompany> {
    readonly all: Map<string, { id: string | null; kind: string; status: string; cents: number }>;
    charges: string;
    answer: PretendCompany["answer"];
    say(message: { id: string } | { reference: string }): Promise<{
      headers: Headers;
      body: string;
    }>;
  }
  export const PretendKitepay: new () => Pretend;
}
