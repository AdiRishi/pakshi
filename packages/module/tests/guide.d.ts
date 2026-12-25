// `vitest.config.ts` reads these out of docs/extensions.mdx. The checks of the docs compile them.
declare module "guide:kitepay" {
  import type { PaymentProvider } from "@pakshi/module";

  export const kitepay: PaymentProvider<"MUR" | "EUR">;
}
declare module "guide:pretend-kitepay" {
  import type { PretendCompany } from "@pakshi/module/testing";

  interface Kept {
    kind: string;
    status: string;
    cents: number;
  }
  export class PretendKitepay implements Required<PretendCompany> {
    readonly all: Map<string, Kept>;
    charges: string;
    answer: Required<PretendCompany>["answer"];
    pay: Required<PretendCompany>["pay"];
    payments: Required<PretendCompany>["payments"];
    amountOf: Required<PretendCompany>["amountOf"];
    notice: Required<PretendCompany>["notice"];
    get refunds(): readonly Kept[];
  }
}
