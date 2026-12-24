import type * as Commerce from "@repo/commerce-contract/site";
import type * as Content from "@repo/content-contract/site";
import type { ModuleOperations as DataOperations } from "@repo/data-contract/staff";
import * as Projection from "@repo/forms-contract/projection";
import type * as Forms from "@repo/forms-contract/site";
import type * as Media from "@repo/media-contract/site";
import type * as Orders from "@repo/orders-contract/site";
import type { Invitation, Member, Session } from "@repo/permissions";
import type { Json } from "@repo/protocol";
import type { WorkflowSignal } from "@repo/workflow-protocol";
import type {
  WorkflowDetail,
  WorkflowList,
  WorkflowQuery,
  WorkflowReport,
  WorkflowStart,
} from "@repo/workflow-protocol/runtime";

export type {
  ActionResult,
  CommitResult,
  Filters,
  ListInput,
  RecordPage,
  StaffAction,
  StaffCollection,
  StoredRecord,
} from "@repo/data-contract/site";
export type { Json } from "@repo/protocol";
export type {
  WorkflowDetail,
  WorkflowField,
  WorkflowList,
  WorkflowQuery,
  WorkflowReport,
  WorkflowStart,
} from "@repo/workflow-protocol/runtime";
export type { WorkflowSignal } from "@repo/workflow-protocol";

export type {
  Overview as CommerceOverview,
  SaveResult as CommerceSaveResult,
  Product,
  Variant,
  Fulfilment,
  Price,
  TaxRule,
  ShippingRule,
  Discount,
  Stock,
  GiftCard,
  BalanceChange,
  SaveProduct,
  SaveVariant,
  SavePrice,
  SaveTax,
  SaveShipping,
  SaveDiscount,
  AdjustStock,
  IssueGiftCard,
  AdjustGiftCard,
  StockQuery,
  GiftQuery,
} from "@repo/commerce-contract/site";

export type {
  OrderList,
  OrderLookup,
  OrderTerms,
  OrderLine,
  OrderDelivery,
  OrderQuantity,
  OrderStatus,
  OrderChange,
  RefundEvidence,
} from "@repo/orders-contract/site";

export interface StaffOrder extends Orders.StaffOrder {
  readonly linkAvailable: boolean;
  /** Gift credit that went back to the card, in minor units. */
  readonly giftReturned: number;
  readonly balance: RefundHistory | null;
}

export interface OrderPage {
  readonly items: readonly (Orders.OrderPage["items"][number] & {
    readonly balance: RefundBalance | null;
  })[];
  readonly nextCursor: string | null;
}

export type OrderUpdate =
  | { readonly status: "updated"; readonly order: StaffOrder }
  | Exclude<Orders.OrderUpdate, { status: "updated" }>;

export interface OrderLink extends Orders.OrderLookup {
  readonly url: string;
  readonly expiresAt: number;
}

export interface RefundBalance {
  /** Verified refunds of the provider charge, in minor units. */
  readonly refunded: number;
  readonly pending: number;
  /** A verified refund is still being applied to the purchase. */
  readonly applying: boolean;
  /** The buyer's bank is reviewing part of the charge. */
  readonly disputed: boolean;
  /** A dispute that had counted as lost was won, and the customer hasn't been refunded in full. */
  readonly overturned: boolean;
  /** Includes a confirmed reversal of a zero-due sale. */
  readonly full: boolean;
  /** The latest refund failed. */
  readonly failed: boolean;
  /** A failed refund has no provider ID, so check with the provider before refunding the rest. */
  readonly unconfirmed: boolean;
}

export interface RefundHistory extends RefundBalance {
  /** Reuse this key for retries. Read the new balance before requesting another refund. */
  readonly nextKey: string | null;
  readonly attempts: readonly {
    readonly kind: "refund" | "dispute";
    readonly refundId: string | null;
    readonly amount: number;
    readonly createdAt: number;
    readonly status: "pending" | "succeeded" | "failed";
    readonly applied: boolean;
  }[];
}

export interface PaymentSummary {
  readonly checkoutId: string;
  readonly createdAt: number;
  readonly title: string;
  readonly amount: number;
  readonly currency: string;
  readonly status: "pending" | "paid" | "expired" | "rejected";
  readonly fulfilled: boolean;
  readonly balance: RefundBalance;
}

export interface StaffPayment extends PaymentSummary {
  readonly recipientId: string | null;
  readonly paymentId: string | null;
  readonly giftCard: number;
  /** Gift credit that went back to the card, in minor units. */
  readonly giftReturned: number;
  /** The tax in the whole purchase, in minor units. */
  readonly tax: number;
  readonly taxMode: "inclusive" | "exclusive";
  readonly hasGoods: boolean;
  readonly hasAccess: boolean;
  readonly balance: RefundHistory;
}

export interface PaymentPage {
  readonly items: readonly PaymentSummary[];
  readonly nextCursor: string | null;
}

export interface PaymentList {
  readonly q?: string;
  readonly status?: PaymentSummary["status"] | "refunding" | "refunded" | "failed";
  readonly cursor?: string;
  readonly limit?: number;
}

export interface RefundInput {
  readonly checkoutId: string;
  /** Use balance.nextKey from the order or payment being refunded. */
  readonly idempotencyKey: string;
  readonly amount: number;
}

/** What the payment provider says about a saved checkout. Use it after restoring the database. */
export type Reconciliation =
  | {
      readonly checkoutId: string;
      readonly status: "pending" | "expired" | "rejected";
    }
  | {
      readonly checkoutId: string;
      readonly status: "paid";
      readonly fulfilment: "pending" | "fulfilled";
      readonly refunded: number;
    }
  | { readonly status: "missing" | "unreachable" };

export type RefundResult =
  | { readonly status: "invalid" | "unpaid" | "unsupported" | "conflict" | "excess" }
  | { readonly status: "pending" | "succeeded" | "failed"; readonly refunded: number };

export type {
  ContentConfig,
  Field,
  Fields,
  Collection,
  Value,
  Values,
  Entry,
  Change,
  Revision,
  DraftQuery,
  DraftPage,
  PreviewGrant,
  Draft as ContentDraft,
} from "@repo/content-contract/site";

interface EditorFields {
  /** Every top-level field shown by the editor, including blank fields. */
  readonly fields: readonly string[];
}

export type ContentWrite = Content.Write & EditorFields;
export type Decision = Content.Decision & EditorFields;
export type Schedule = Content.Schedule & EditorFields;
export type Restore = Content.Restore & EditorFields;

export type {
  MediaConfig,
  MediaSize,
  MediaVariant,
  MediaView,
  MediaAsset,
  MediaQuery,
  MediaPage,
  MediaUpdate,
  MediaUpload,
} from "@repo/media-contract/site";

export {
  permissions,
  type Invitation,
  type Member,
  type Permission,
  type Session,
} from "@repo/permissions";

export { fileTypes, maxFileBytes, validateQuestions } from "@repo/forms-contract/projection";

type Editable<T> = { -readonly [Key in keyof T]: Editable<T[Key]> };
export type Control = Forms.Control;
export type Answers = Editable<Forms.Answers>;
export type Question = Editable<Forms.Question>;
export type Draft = Editable<Forms.Draft>;
export type DraftResult = Editable<Forms.DraftResult>;
export type PublishResult = Editable<Forms.PublishResult>;
export type FormSummary = Editable<Forms.FormSummary>;
export type InboxItem = Editable<Forms.InboxItem>;
export type InboxQuery = Forms.InboxQuery;
export type InboxPage = Editable<Forms.InboxPage>;
export type RetentionDays = Forms.Retention["days"];
export type SubmissionDetail = Editable<Forms.SubmissionDetail>;

export function localizeQuestion(question: Question, locale?: string): Question;
export function localizeQuestion(question: Question, locale?: string) {
  return Projection.localizeQuestion(question, locale);
}

export function projectForm(
  questions: readonly Question[],
  answers: Answers,
  locale?: string,
): Editable<ReturnType<typeof Projection.projectForm>>;
export function projectForm(questions: readonly Question[], answers: Answers, locale?: string) {
  return Projection.projectForm(questions, answers, locale);
}

type SignIn = { email: string; password: string };
type ResetPassword = SignIn & { token: string };
type AcceptInvitation = { token: string; name: string; password: string };
type Invite = { email: string; permissions: string[] };
type StaffInput =
  | SignIn
  | ResetPassword
  | AcceptInvitation
  | Invite
  | Pick<Invite, "permissions">
  | Draft
  | Pick<Draft, "version">
  | Forms.InboxChange
  | (Forms.Retention & { previous: RetentionDays })
  | Content.Write
  | Content.Decision
  | Media.MediaUpdate
  | Commerce.SaveProduct
  | Commerce.SaveVariant
  | Commerce.SavePrice
  | Commerce.SaveTax
  | Commerce.SaveShipping
  | Commerce.SaveDiscount
  | Commerce.AdjustStock
  | Commerce.IssueGiftCard
  | Commerce.AdjustGiftCard
  | Commerce.StockQuery
  | Commerce.GiftQuery
  | Orders.OrderList
  | Orders.OrderLookup
  | Orders.OrderChange
  | PaymentList
  | Pick<StaffPayment, "checkoutId">
  | RefundInput
  | WorkflowStart
  | WorkflowSignal
  | FormData;

export class StaffError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Studio request failed (HTTP ${status}).`);
    this.status = status;
  }
}

function segment(id: string) {
  if (!id || id === "." || id === "..") throw new Error("Invalid resource identifier");
  return encodeURIComponent(id);
}

function contentPath(collection: string, id?: string) {
  const path = "content/" + segment(collection);
  return id === undefined ? path : path + "/" + segment(id);
}

// Older Runtimes reject extra JSON properties but ignore query parameters on POST.
function editorPath(path: string, fields: readonly string[]) {
  const params = new URLSearchParams();
  for (const field of fields) params.append("field", field);
  return path + "?" + params;
}

function search(query: InboxQuery | Content.DraftQuery | Media.MediaQuery | WorkflowQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && (value !== "" || key === "folder")) params.set(key, String(value));
  }
  return params;
}

type Declared = { readonly handlers?: { readonly staff?: object } };
type Operations<Module extends Declared> = NonNullable<NonNullable<Module["handlers"]>["staff"]>;
type InputOf<Operation> = Operation extends { input?: (input: infer Input) => void }
  ? Input
  : never;
type OutputOf<Operation> = Operation extends { output?: infer Output } ? Output : never;

export interface ModuleCaller<Module extends Declared> {
  <Name extends keyof Operations<Module> & string>(
    operation: Name,
    input: InputOf<Operations<Module>[Name]>,
  ): Promise<OutputOf<Operations<Module>[Name]>>;
}

export interface JobFailure {
  readonly id: string;
  readonly module: string;
  readonly name: string;
  /** The queue still holds a `retrying` job. A `failed` one waits for staff. */
  readonly status: "retrying" | "failed";
  readonly attempts: number;
  readonly error: string;
  readonly failedAt: string;
}

export interface JobSchedule {
  readonly module: string;
  readonly name: string;
  readonly cron: string;
  readonly timezone: string;
  readonly nextAt: string | null;
  readonly lastAt: string | null;
}

type Declares<Input, Output> = { input?: (input: Input) => void; output?: Output };
type DataModule = { handlers?: { staff: DataOperations } };
type JobsModule = {
  handlers?: {
    staff: {
      list: Declares<
        { readonly before?: string },
        { readonly failures: readonly JobFailure[]; readonly schedules: readonly JobSchedule[] }
      >;
      retry: Declares<{ readonly id: string }, { readonly retried: boolean }>;
      run: Declares<
        { readonly module: string; readonly name: string; readonly id: string },
        { readonly started: boolean }
      >;
    };
  };
};

export function createStaffClient(base: URL) {
  async function send(path: string, method: string, body?: StaffInput) {
    const response = await fetch(new URL(path, base), {
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      method,
      ...(body instanceof FormData
        ? { body }
        : {
            headers: { "Content-Type": "application/json" },
            body: body ? JSON.stringify(body) : null,
          }),
    });
    if (!response.ok) throw new StaffError(response.status);
    return response;
  }

  async function request<T>(path: string, method = "GET", body?: StaffInput): Promise<T> {
    return (await send(path, method, body)).json();
  }

  function callModule<Module extends Declared>(module: string): ModuleCaller<Module>;
  function callModule(module: string) {
    return async (operation: string, input: Json) => {
      const path = "api/" + segment(module) + "/" + segment(operation);
      const response = await fetch(new URL(path, base), {
        method: "POST",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!response.ok) throw new StaffError(response.status);
      return response.json();
    };
  }

  function decide<T = Content.Change>(
    collection: string,
    action: string,
    { id, locale, version, fields }: Decision,
    extra?: Pick<Content.Schedule, "at"> | Pick<Content.Restore, "revision">,
  ) {
    return request<T>(editorPath(contentPath(collection, id) + "/" + action, fields), "POST", {
      id,
      locale,
      version,
      ...extra,
    });
  }

  return {
    commerce: {
      overview() {
        return request<Commerce.Overview>("commerce");
      },
      saveProduct(input: Commerce.SaveProduct) {
        return request<Commerce.SaveResult>("commerce/save-product", "POST", input);
      },
      saveVariant(input: Commerce.SaveVariant) {
        return request<Commerce.SaveResult>("commerce/save-variant", "POST", input);
      },
      savePrice(input: Commerce.SavePrice) {
        return request<Commerce.SaveResult>("commerce/save-price", "POST", input);
      },
      saveTax(input: Commerce.SaveTax) {
        return request<Commerce.SaveResult>("commerce/save-tax", "POST", input);
      },
      saveShipping(input: Commerce.SaveShipping) {
        return request<Commerce.SaveResult>("commerce/save-shipping", "POST", input);
      },
      saveDiscount(input: Commerce.SaveDiscount) {
        return request<Commerce.SaveResult>("commerce/save-discount", "POST", input);
      },
      adjustStock(input: Commerce.AdjustStock) {
        return request<Commerce.SaveResult>("commerce/adjust-stock", "POST", input);
      },
      issueGiftCard(input: Commerce.IssueGiftCard) {
        return request<Commerce.SaveResult>("commerce/issue-gift-card", "POST", input);
      },
      adjustGiftCard(input: Commerce.AdjustGiftCard) {
        return request<Commerce.SaveResult>("commerce/adjust-gift-card", "POST", input);
      },
      stockChanges(query: Commerce.StockQuery) {
        return request<readonly Commerce.BalanceChange[]>("commerce/stock-changes", "POST", query);
      },
      giftChanges(query: Commerce.GiftQuery) {
        return request<readonly Commerce.BalanceChange[]>("commerce/gift-changes", "POST", query);
      },
    },
    orders: {
      list(query: Orders.OrderList = {}) {
        return request<OrderPage>("orders/list", "POST", query);
      },
      get(input: Orders.OrderLookup) {
        return request<StaffOrder | null>("orders/get", "POST", input);
      },
      update(input: Orders.OrderChange) {
        return request<OrderUpdate>("orders/update", "POST", input);
      },
      issueLink(input: Orders.OrderLookup) {
        return request<OrderLink | null>("orders/issue-link", "POST", input);
      },
    },
    payments: {
      list(query: PaymentList = {}) {
        return request<PaymentPage>("payments/list", "POST", query);
      },
      get(input: Pick<StaffPayment, "checkoutId">) {
        return request<StaffPayment | null>("payments/get", "POST", input);
      },
      refund(input: RefundInput) {
        return request<RefundResult>("payments/refund", "POST", input);
      },
      reconcile(input: { readonly checkoutId: string }) {
        return request<Reconciliation>("payments/reconcile", "POST", input);
      },
    },
    /** Calls the staff operations of any module, typed from its Runtime declaration. */
    module: callModule,
    data: callModule<DataModule>("data"),
    jobs: callModule<JobsModule>("jobs"),
    workflows: {
      list(query: WorkflowQuery = {}) {
        return request<WorkflowList>("workflows?" + search(query));
      },
      /** Repeat a lost start with the same key and input. */
      start({ name, key, input }: WorkflowStart) {
        return request<WorkflowReport>("workflows", "POST", { name, key, input });
      },
      get(id: string) {
        return request<WorkflowDetail>("workflows/" + segment(id));
      },
      /** A run accepts one payload for each event type. */
      signal(id: string, { type, payload }: WorkflowSignal) {
        return request<WorkflowReport>("workflows/" + segment(id) + "/signals", "POST", {
          type,
          payload,
        });
      },
    },
    media: {
      list(query: Media.MediaQuery = {}) {
        return request<Media.MediaPage>("media?" + search(query));
      },
      get(id: string) {
        return request<Media.MediaAsset | null>("media/" + segment(id));
      },
      upload({ original, small, large, alt, folder }: Media.MediaUpload) {
        const form = new FormData();
        form.set("original", original);
        form.set("small", small);
        if (large) form.set("large", large);
        form.set("alt", alt);
        form.set("folder", folder);
        return request<Media.MediaAsset>("media", "POST", form);
      },
      update(id: string, { version, alt, folder, archived }: Media.MediaUpdate) {
        return request<Media.MediaAsset>("media/" + segment(id), "PUT", {
          version,
          alt,
          folder,
          archived,
        });
      },
      url(id: string, size: Media.MediaSize | "original") {
        return new URL("media/" + segment(id) + "/" + segment(size), base).href;
      },
    },
    content: {
      config() {
        return request<Content.ContentConfig | null>("content");
      },
      drafts(collection: string, query: Content.DraftQuery) {
        return request<Content.DraftPage>(contentPath(collection) + "?" + search(query));
      },
      draft(collection: string, id: string, locale: string) {
        return request<Content.Draft | null>(
          contentPath(collection, id) + "?" + search({ locale }),
        );
      },
      history(collection: string, id: string, locale: string) {
        return request<Content.Revision[]>(
          contentPath(collection, id) + "/history?" + search({ locale }),
        );
      },
      save(collection: string, { id, locale, version, data, fields }: ContentWrite) {
        return request<Content.Change>(editorPath(contentPath(collection), fields), "POST", {
          ...(id !== undefined && { id }),
          ...(version !== undefined && { version }),
          locale,
          data,
        });
      },
      publish(collection: string, input: Decision) {
        return decide(collection, "publish", input);
      },
      withdraw(collection: string, input: Decision) {
        return decide(collection, "withdraw", input);
      },
      schedule(collection: string, input: Schedule) {
        return decide(collection, "schedule", input, { at: input.at });
      },
      cancel(collection: string, input: Decision) {
        return decide(collection, "cancel", input);
      },
      restore(collection: string, input: Restore) {
        return decide(collection, "restore", input, { revision: input.revision });
      },
      preview(collection: string, input: Decision) {
        return decide<Content.PreviewGrant>(collection, "preview", input);
      },
    },
    async session() {
      try {
        return await request<Session>("session");
      } catch (error) {
        if (error instanceof StaffError && error.status === 401) return null;
        throw error;
      }
    },
    signIn(input: SignIn) {
      return request<Session>("session", "POST", input);
    },
    async resetPassword(input: ResetPassword) {
      await send("password-resets/complete", "POST", input);
    },
    async signOut() {
      await send("session", "DELETE");
    },
    accept(input: AcceptInvitation) {
      return request<Session>("invitations/accept", "POST", input);
    },
    team() {
      return request<{ members: Member[]; invitations: Invitation[] }>("team");
    },
    invite(input: Invite) {
      return request<{ token: string }>("invitations", "POST", input);
    },
    async cancelInvite(id: string) {
      await send("invitations/" + segment(id), "DELETE");
    },
    async removeMember(id: string) {
      await send("team/" + segment(id), "DELETE");
    },
    async updateMember(id: string, permissions: string[]) {
      await send("team/" + segment(id), "PUT", { permissions });
    },
    inbox(query: InboxQuery = {}) {
      return request<InboxPage>("inbox?" + search(query));
    },
    async unreadCount() {
      const { unread } = await request<Pick<InboxPage, "unread">>("inbox/unread");
      return unread;
    },
    exportUrl(query: Omit<InboxQuery, "cursor"> & { form: string }) {
      const params = search(query);
      params.delete("cursor");
      return new URL("inbox/export?" + params, base).href;
    },
    async open(receipt: string) {
      const detail = await request<SubmissionDetail>("submissions/" + segment(receipt));
      // Managed Studio can run against a Runtime deployed before file questions.
      detail.attachments ??= {};
      return detail;
    },
    attachmentUrl(receipt: string, questionId: string) {
      const url = new URL("attachments/" + segment(receipt), base);
      url.searchParams.set("question", questionId);
      return url.href;
    },
    async mark(receipt: string, change: Forms.InboxChange) {
      await send("inbox/" + segment(receipt), "PATCH", change);
    },
    async deleteSubmission(receipt: string) {
      await send("submissions/" + segment(receipt), "DELETE");
    },
    retryWebhook(receipt: string) {
      return request<{ retried: boolean }>(
        "submissions/" + segment(receipt) + "/retry-webhook",
        "POST",
      );
    },
    retry(receipt: string) {
      return request<{ retried: boolean }>("submissions/" + segment(receipt) + "/retry", "POST");
    },
    forms() {
      return request<FormSummary[]>("forms");
    },
    retention(form: string) {
      return request<Editable<Forms.Retention>>("forms/" + segment(form) + "/retention");
    },
    async setRetention(form: string, days: RetentionDays, previous: RetentionDays) {
      await send("forms/" + segment(form) + "/retention", "PUT", { days, previous });
    },
    draft(id: string) {
      return request<Draft>("forms/" + segment(id) + "/draft");
    },
    saveDraft(id: string, draft: Draft) {
      return request<DraftResult>("forms/" + segment(id) + "/draft", "PUT", draft);
    },
    publish(id: string, version: number) {
      return request<PublishResult>("forms/" + segment(id) + "/publish", "POST", { version });
    },
  };
}

export type StaffClient = ReturnType<typeof createStaffClient>;
