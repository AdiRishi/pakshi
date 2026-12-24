import type { ModuleOperations as AuthOperations } from "@repo/auth-contract/staff";
import type { ModuleOperations as CommerceOperations } from "@repo/commerce-contract/operations";
import type { ModuleOperations as ContentOperations } from "@repo/content-contract/staff";
import * as Projection from "@repo/forms-contract/projection";
import type * as Forms from "@repo/forms-contract/site";
import type { ModuleOperations as FormsOperations } from "@repo/forms-contract/staff";
import type { MediaStarted, MediaUpload, MediaUploaded } from "@repo/media-contract/site";
import type { ModuleOperations as MediaOperations } from "@repo/media-contract/staff";
import type { ModuleOperations as OrdersOperations } from "@repo/orders-contract/operations";
import type { ModuleOperations as PaymentsOperations } from "@repo/payments-contract/operations";
import type * as Payments from "@repo/payments-contract/site";
import type { Accounts, Invitation, Member, Session } from "@repo/permissions";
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

export type { TwoStepChoice, VisitorChoice } from "@repo/auth-contract/site";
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
  RecordChanges,
  RecordRow,
  RecordValues,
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
  SaveVariantResult,
  Category,
  SaveCategory,
  DeleteCategory,
  Arrange,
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
  OrderContact,
  OrderDelivery,
  OrderQuantity,
  OrderStatus,
  OrderChange,
  OrderLink,
  OrderPage,
  OrderUpdate,
  StaffOrder,
} from "@repo/orders-contract/site";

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
  MediaDelete,
  MediaDeleted,
  MediaUse,
  MediaUpdate,
  MediaUpdated,
  MediaUpload,
  MediaUploaded,
} from "@repo/media-contract/site";

export {
  type Accounts,
  type Invitation,
  type Member,
  type ModulePermission,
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
type ResetRequest = { email: string; locale: "en" | "fr" };
type NewPassword = { current: string; password: string };
type AcceptInvitation = { token: string; name: string; password: string };
type Invite = { email: string; permissions: string[] };
type StaffInput =
  | SignIn
  | ResetPassword
  | ResetRequest
  | NewPassword
  | Pick<SignIn, "password">
  | AcceptInvitation
  | Invite
  | Pick<Invite, "permissions">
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
  readonly timeZone: string;
  readonly nextAt: string;
  readonly lastAt: string | null;
}

type Declares<Input, Output> = { input?: (input: Input) => void; output?: Output };
/** What a page can offer. Its entry says which of these this member may use. */
type PageOperations<
  Listed extends Studio.Row = Studio.Row,
  Added = Studio.CreateInput["values"],
  Changed = Studio.UpdateInput["changes"],
  Saved = { readonly row?: Studio.Row },
> = {
  list: Declares<Studio.PageQuery, Studio.RowPage<Listed>>;
  titles: Declares<Studio.TitlesQuery, readonly Studio.Title[]>;
  create: Declares<Studio.CreateInput<Added>, Studio.SaveResult<Saved>>;
  update: Declares<Studio.UpdateInput<Changed>, Studio.SaveResult<Saved>>;
  delete: Declares<Studio.DeleteInput, Studio.DeleteResult>;
  [action: `run.${string}`]: Declares<Studio.ActionInput, Studio.ActionResult>;
};
type Page = { handlers?: { staff: PageOperations } };

type RecordFields = Readonly<
  Record<string, { readonly fields: Studio.PageEntry["fields"]; readonly internal?: boolean }>
>;
/** The part of a site's definition that says what its records hold. */
export interface SiteDefinition {
  readonly collections: RecordFields;
}
type Shown<C extends RecordFields> = {
  [Name in keyof C & string]: C[Name] extends { internal: true } ? never : Name;
}[keyof C & string];
/** The names of a module's pages. Only the site's own collections are known in advance. */
type PageName<C extends RecordFields, Module extends string> = Module extends "data"
  ? Shown<C>
  : string;
type PageOf<C extends RecordFields, Module extends string, Name> = string extends keyof C
  ? Page
  : Module extends "data"
    ? Name extends keyof C
      ? RecordsPage<C[Name]["fields"]>
      : never
    : Page;
type RecordsPage<F extends Studio.PageEntry["fields"]> = {
  handlers?: {
    staff: PageOperations<
      Studio.RecordRow<F>,
      Studio.RecordValues<F>,
      Studio.RecordChanges<F>,
      { readonly row: Studio.RecordRow<F> }
    >;
  };
};
type AuthModule = { handlers?: { staff: AuthOperations } };
type CommerceModule = { handlers?: { staff: CommerceOperations } };
type ContentModule = { handlers?: { staff: ContentOperations } };
type MediaModule = { handlers?: { staff: MediaOperations } };
type OrdersModule = { handlers?: { staff: OrdersOperations } };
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

export type UploadDetails = Partial<Pick<MediaUpload, "alt" | "folder" | "private">>;

export interface SendOptions {
  /** Gets the number of bytes that have arrived. */
  readonly onProgress?: (bytes: number) => void;
  readonly signal?: AbortSignal;
}

/** A part that a bad connection stops is sent again after each of these times, in seconds. */
const pauses = [1, 2, 4, 8, 15];

function prepareUpload(
  media: ModuleCaller<MediaModule>,
  fetchStaff: (path: string, method: string, body: Blob, signal?: AbortSignal) => Promise<Response>,
  file: File,
  { alt = "", folder = "", private: isPrivate = false }: UploadDetails,
) {
  let started: MediaStarted | undefined;
  const parts: string[] = [];

  async function sendPart(id: string, body: Blob, signal?: AbortSignal) {
    const query = new URLSearchParams({ id, part: String(parts.length + 1) }).toString();
    for (let tries = 0; ; tries++)
      try {
        const answer = await fetchStaff("api/media/part?" + query, "PUT", body, signal);
        const { tag }: { tag: string } = await answer.json();
        return tag;
      } catch (error) {
        const pause = pauses[tries];
        const refused = error instanceof StaffError && error.status < 500;
        if (refused || pause === undefined || signal?.aborted) throw error;
        await new Promise((done) => setTimeout(done, pause * 1000));
      }
  }

  return {
    async send({ onProgress, signal }: SendOptions = {}): Promise<MediaUploaded> {
      const { name, type, size } = file;
      started ??= await media("start", {
        name,
        type,
        bytes: size,
        alt,
        folder,
        private: isPrivate,
      });
      if (started.status === "refused") return started;
      const { id, partBytes } = started;
      for (let from = parts.length * partBytes; from < size; from += partBytes) {
        parts.push(await sendPart(id, file.slice(from, from + partBytes), signal));
        onProgress?.(Math.min(size, from + partBytes));
      }
      return media("finish", { id, parts });
    },
  };
}
export type Upload = ReturnType<typeof prepareUpload>;

/**
 * Calls the staff API. In a browser, the staff member's session goes along by itself. Outside
 * one, pass the operator's `Authorization` header. `createStaffClient<typeof config>` types the
 * rows of the site's own collections.
 */
export function createStaffClient<Site extends SiteDefinition = SiteDefinition>(
  base: URL,
  headers: Readonly<Record<string, string>> = {},
) {
  async function fetchStaff(
    path: string,
    method: string,
    body: string | Blob | null,
    signal: AbortSignal | null = null,
  ) {
    const response = await fetch(new URL(path, base), {
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      signal,
      method,
      headers: body instanceof Blob ? headers : { ...headers, "Content-Type": "application/json" },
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

  const media = callModule<MediaModule>("media");

  return {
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
    page: <Module extends string, Name extends PageName<Site["collections"], Module>>(
      module: Module,
      page: Name,
    ) => callModule<PageOf<Site["collections"], Module, Name>>(module, page),
    auth: callModule<AuthModule>("auth"),
    commerce: callModule<CommerceModule>("commerce"),
    content: callModule<ContentModule>("content"),
    media,
    /**
     * Adds an image or any other file to the library, in parts. `await staff.upload(file).send()`
     * is enough. After an error, `send` goes on where it stopped.
     */
    upload: (file: File, details: UploadDetails = {}) =>
      prepareUpload(media, fetchStaff, file, details),
    forms: callModule<FormsModule>("forms"),
    jobs: callModule<JobsModule>("jobs"),
    orders: callModule<OrdersModule>("orders"),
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
    /** Who keeps the staff accounts. Needs no sign-in. */
    accounts() {
      return request<Accounts>("accounts");
    },
    /** Emails a reset link, if the address has an account. The answer never says whether it has. */
    async requestPasswordReset(input: ResetRequest) {
      await send("password-resets/request", "POST", input);
    },
    /** Ends this person's other sessions. */
    async changePassword(input: NewPassword) {
      await send("password", "PUT", input);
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
    /** Makes this member the owner. The present owner confirms it with their password. */
    async handOver(id: string, password: string) {
      await send("team/" + segment(id) + "/owner", "PUT", { password });
    },
    async updateMember(id: string, permissions: string[]) {
      await send("team/" + segment(id), "PUT", { permissions });
    },
  };
}

export type StaffClient<Site extends SiteDefinition = SiteDefinition> = ReturnType<
  typeof createStaffClient<Site>
>;
