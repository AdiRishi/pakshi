/**
 * Names a quote and the module that priced it. Only that module's client makes one, so `source`
 * is not assignable from a string that a site writes itself.
 */
export interface QuoteReference {
  readonly id: string;
  readonly source: string & { readonly pricedBy: "a module's own client" };
}
