import { checkProvider } from "@repo/definition/check";
import type { Document as InvoiceDocument, InvoiceAnswer } from "@repo/invoices/contract";
import type { InvoiceProvider } from "pakshi/extension";

export type { InvoiceAnswer, InvoiceDocument, InvoiceProvider };

type Keys<Secret extends string> = Readonly<Record<Secret, string>>;
type Lookup = { readonly submission: string };
type Submission = Lookup & { readonly document: InvoiceDocument };

export interface NewInvoiceProvider<Secret extends string> {
  /** Permanent, in small letters and digits. Outstanding submissions keep this authority. */
  readonly id: string;
  readonly title: string;
  /** Prefix names with the ID in capitals. Each value tells the owner where to find the key. */
  readonly secrets: Keys<Secret>;
  /** Use submission as the idempotency key, even on retry. Reject only on a definitive refusal. */
  readonly submit: (
    request: Submission,
    secrets: Keys<NoInfer<Secret>>,
  ) => Promise<Exclude<InvoiceAnswer, { status: "absent" }>>;
  /** Return absent only when another submission is safe. For an uncertain answer, throw or return pending. */
  readonly lookup: (request: Lookup, secrets: Keys<NoInfer<Secret>>) => Promise<InvoiceAnswer>;
}

/** Connects payments.invoiceProvider to an invoicing authority in the site Worker. */
export function defineInvoiceProvider<
  const Id extends string,
  const Secret extends `${Uppercase<Id>}_${string}`,
>(provider: NewInvoiceProvider<Secret> & { readonly id: Id }): InvoiceProvider;
export function defineInvoiceProvider(provider: NewInvoiceProvider<string>): InvoiceProvider {
  const { id, title, secrets } = provider;
  const problems = checkProvider(id, Object.keys(secrets), "invoice provider");
  if (problems.length) throw new Error(problems.join("\n"));
  return {
    about: { id, title, secrets },
    async answer({
      request,
      secrets: keys,
    }: {
      request: Lookup | Submission;
      secrets: Keys<string>;
    }) {
      try {
        return "document" in request
          ? await provider.submit(request, keys)
          : await provider.lookup(request, keys);
      } catch {
        // Provider errors can contain credentials. The authority may already have the document.
        return { status: "pending" };
      }
    },
  };
}
