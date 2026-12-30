import { defineInvoiceProvider, type InvoiceAnswer } from "@pakshi/module";

const records = new Map<string, InvoiceAnswer>();

export const registry = defineInvoiceProvider({
  id: "registry",
  title: "Document registry",
  secrets: { REGISTRY_KEY: "Use your filing key." },
  async submit({ submission, document }, keys) {
    if (keys.REGISTRY_KEY !== "sample" || Object.keys(keys).length !== 1)
      throw new Error("Wrong account");
    if (document.buyer.kind === "individual")
      return { status: "rejected", reason: "Business only" };
    records.set(submission, {
      status: "accepted",
      registration: { number: `R-${document.number}`, code: document.buyer.name },
    });
    throw new Error("Lost reply");
  },
  async lookup({ submission }, keys) {
    if (keys.REGISTRY_KEY !== "sample") throw new Error("Wrong account");
    return records.get(submission) ?? { status: "absent" };
  },
});
