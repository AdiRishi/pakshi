import type * as Commerce from "@repo/commerce-contract/site";
import type { ModuleOperations as ContentOperations } from "@repo/content-contract/staff";
import * as Projection from "@repo/forms-contract/projection";
import type * as Forms from "@repo/forms-contract/site";
import type { ModuleOperations as FormsOperations } from "@repo/forms-contract/staff";
import type { MediaUpload, MediaUploaded } from "@repo/media-contract/site";
import type { ModuleOperations as MediaOperations } from "@repo/media-contract/staff";
import type * as Orders from "@repo/orders-contract/site";
import type { ModuleOperations as PaymentsOperations } from "@repo/payments-contract/operations";
import type * as Payments from "@repo/payments-contract/site";
import type { Invitation, Member, Session } from "@repo/permissions";
import type { Json } from "@repo/protocol";
import type * as Studio from "@repo/studio-contract/site";
import type { WorkflowSignal } from "@repo/workflow-protocol";
import type {
  WorkflowDetail,
  WorkflowList,
  WorkflowQuery,
  WorkflowReport,
  WorkflowStart,
} from "@repo/workflow-protocol/runtime";

export type { Json } from "@repo/protocol";
export type {
  ActionInput,
  ActionResult,
  Badges,
  CreateInput,
  DeleteInput,
  DeleteResult,
  Filters,
  GroupEntry,
  HealthProblem,
  Icon as StudioIcon,
  Label,
  PageAction,
  PageEntry,
  PageQuery,
  Row,
  RowPage,
  SaveResult,
  ScreenEntry,
  StudioEntry,
  Title,
  TitlesQuery,
  UpdateInput,
} from "@repo/studio-contract/site";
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
} from "@repo/orders-contract/site";

export interface StaffOrder extends Orders.StaffOrder {
  readonly linkAvailable: boolean;
  /** Gift credit that went back to the card, in minor units. */
  readonly giftReturned: number;
  readonly balance: Payments.RefundHistory | null;
  /** Whether the buyer has what they paid for. Staff can try a failed delivery again. */
  readonly delivery: "pending" | "failed" | "done" | null;
  /** The modules that deliver this sale. It waits while one of them is switched off. */
  readonly needs: readonly string[];
}

export interface OrderPage {
  readonly items: readonly (Orders.OrderPage["items"][number] & {
    readonly balance: Payments.RefundBalance | null;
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

export type { RefundBalance, RefundHistory } from "@repo/payments-contract/site";
export type RefundInput = Payments.RefundInput;
export type RefundResult = Payments.RefundResult;
export type PaymentList = Payments.PaymentList;
export type PaymentPage = Payments.PaymentPage;
export type PaymentSummary = PaymentPage["items"][number];
export type StaffPayment = Payments.PaymentDetail;
export type SettleInput = Payments.SettleInput;
export type UnansweredItem = Payments.Unanswered;
/** What the payment provider says about a saved checkout. Use it after restoring the database. */
export type Reconciliation = Payments.Reconciliation;

export type {
  Deletion,
  StaffConfig as ContentConfig,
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

export type {
  MediaSize,
  MediaVariant,
  MediaView,
  MediaAsset,
  MediaQuery,
  MediaPage,
  MediaUpdate,
  MediaUpdated,
  MediaUpload,
  MediaUploaded,
} from "@repo/media-contract/site";

export {
  permissions,
  type Invitation,
  type Member,
  type ModulePermission,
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
export type InboxPage = Editable<Forms.InboxPage>;
export type RetentionDays = Forms.Retention["days"];
export type SubmissionDetail = Editable<Forms.SubmissionDetail>;
export type { Channel, ExportQuery, InboxQuery } from "@repo/forms-contract/site";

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
  | WorkflowStart
  | WorkflowSignal;

export class StaffError extends Error {
  readonly status: number;

  constructor(status: number, reply = "") {
    super(`Studio request failed (HTTP ${status}). ${reply}`.trimEnd());
    this.status = status;
  }
}

function segment(id: string) {
  if (!id || id === "." || id === "..") throw new Error("Invalid resource identifier");
  return encodeURIComponent(id);
}

function search(query: WorkflowQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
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
/** What a page can offer. Its entry says which of these this member may use. */
type PageOperations = {
  list: Declares<Studio.PageQuery, Studio.RowPage>;
  titles: Declares<Studio.TitlesQuery, readonly Studio.Title[]>;
  create: Declares<Studio.CreateInput, Studio.SaveResult>;
  update: Declares<Studio.UpdateInput, Studio.SaveResult>;
  delete: Declares<Studio.DeleteInput, Studio.DeleteResult>;
  [action: `run.${string}`]: Declares<Studio.ActionInput, Studio.ActionResult>;
};
type Page = { handlers?: { staff: PageOperations } };
type ContentModule = { handlers?: { staff: ContentOperations } };
type MediaModule = { handlers?: { staff: MediaOperations } };
type PaymentsModule = { handlers?: { staff: PaymentsOperations } };
/** An editor changes what it reads, so the results are writable. */
type FormsModule = {
  handlers?: {
    staff: {
      [Name in keyof FormsOperations]: Declares<
        InputOf<FormsOperations[Name]>,
        Editable<OutputOf<FormsOperations[Name]>>
      >;
    };
  };
};
type StudioModule = {
  handlers?: {
    staff: {
      /** What the site's modules offer this member, in the order of the navigation. */
      entries: Declares<null, readonly Studio.StudioEntry[]>;
      badges: Declares<null, Studio.Badges>;
    };
  };
};
type JobsModule = {
  handlers?: {
    staff: {
      list: Declares<
        { readonly before?: string },
        { readonly failures: readonly JobFailure[]; readonly schedules: readonly JobSchedule[] }
      >;
      /** What went wrong and needs a person. The operator alone gets the messages meant for them. */
      health: Declares<null, readonly Studio.HealthProblem[]>;
      retry: Declares<{ readonly id: string }, { readonly retried: boolean }>;
      /** Deletes a failed job and its data. */
      dismiss: Declares<{ readonly id: string }, { readonly dismissed: boolean }>;
      run: Declares<
        { readonly module: string; readonly name: string; readonly id: string },
        { readonly started: boolean }
      >;
    };
  };
};

/**
 * Calls the staff API. In a browser, the staff member's session goes along by itself. Outside
 * one, pass the operator's `Authorization` header.
 */
export function createStaffClient(base: URL, headers: Readonly<Record<string, string>> = {}) {
  async function fetchStaff(path: string, method: string, body: string | FormData | null) {
    const response = await fetch(new URL(path, base), {
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      method,
      // The browser writes the type of a form, because it holds the boundary between the parts.
      headers:
        body instanceof FormData ? headers : { ...headers, "Content-Type": "application/json" },
      body,
    });
    if (!response.ok) throw new StaffError(response.status, await response.text());
    return response;
  }

  function send(path: string, method: string, body?: StaffInput) {
    return fetchStaff(path, method, body ? JSON.stringify(body) : null);
  }

  async function request<T>(path: string, method = "GET", body?: StaffInput): Promise<T> {
    return (await send(path, method, body)).json();
  }

  function callModule<Module extends Declared>(module: string, page?: string): ModuleCaller<Module>;
  function callModule(module: string, page?: string) {
    return async (operation: string, input: Json) => {
      const name = page === undefined ? operation : `${page}.${operation}`;
      const path = "api/" + segment(module) + "/" + segment(name);
      return (await fetchStaff(path, "POST", JSON.stringify(input))).json();
    };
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
    /** Calls the staff operations of any module, typed from its Runtime declaration. */
    module: callModule,
    /** The address of a module's download, or of anything else it answers without JSON. */
    moduleUrl(module: string, name: string, query: Readonly<Record<string, string | undefined>>) {
      const url = new URL("api/" + segment(module) + "/" + segment(name), base);
      for (const [key, value] of Object.entries(query))
        if (value !== undefined) url.searchParams.set(key, value);
      return url.href;
    },
    /** A page of any module, as in `staff.page("data", "bookings")("list", {})`. */
    page: (module: string, page: string) => callModule<Page>(module, page),
    content: callModule<ContentModule>("content"),
    media: callModule<MediaModule>("media"),
    async uploadImage({ original, alt, folder }: MediaUpload): Promise<MediaUploaded> {
      const body = new FormData();
      body.set("original", original);
      body.set("alt", alt);
      body.set("folder", folder);
      return (await fetchStaff("api/media/upload", "POST", body)).json();
    },
    forms: callModule<FormsModule>("forms"),
    jobs: callModule<JobsModule>("jobs"),
    payments: callModule<PaymentsModule>("payments"),
    studio: callModule<StudioModule>("studio"),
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
      /** Deletes an ended run and everything it knows. Its reference cannot start another. */
      async delete(id: string) {
        await send("workflows/" + segment(id) + "/delete", "POST");
      },
      /** A run accepts one payload for each event type. */
      signal(id: string, { type, payload }: WorkflowSignal) {
        return request<WorkflowReport>("workflows/" + segment(id) + "/signals", "POST", {
          type,
          payload,
        });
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
  };
}

export type StaffClient = ReturnType<typeof createStaffClient>;
