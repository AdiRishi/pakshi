import type * as Commerce from "@repo/commerce-contract/site";

type Declares<Input, Output> = { input?: (input: Input) => void; output?: Output };
/** A save names the revision that staff saw. Repeating it with its key returns the first answer. */
type Saves<Input> = Declares<Input, Commerce.SaveResult>;

/** The staff operations of the Commerce module, for clients that do not install the Runtime. */
export type ModuleOperations = {
  overview: Declares<null, Commerce.Overview>;
  /** Changes no revision, so it never gets in the way of an edit. The last one wins. */
  arrange: Declares<Commerce.Arrange, null>;
  saveCategory: Saves<Commerce.SaveCategory>;
  deleteCategory: Saves<Commerce.DeleteCategory>;
  saveProduct: Saves<Commerce.SaveProduct>;
  saveVariant: Declares<Commerce.SaveVariant, Commerce.SaveVariantResult>;
  savePrice: Saves<Commerce.SavePrice>;
  saveTax: Saves<Commerce.SaveTax>;
  saveShipping: Saves<Commerce.SaveShipping>;
  saveDiscount: Saves<Commerce.SaveDiscount>;
  adjustStock: Saves<Commerce.AdjustStock>;
  issueGiftCard: Saves<Commerce.IssueGiftCard>;
  adjustGiftCard: Saves<Commerce.AdjustGiftCard>;
  stockChanges: Declares<Commerce.StockQuery, readonly Commerce.BalanceChange[]>;
  giftChanges: Declares<Commerce.GiftQuery, readonly Commerce.BalanceChange[]>;
};
