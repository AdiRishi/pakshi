import {
  fileTypes,
  localizeQuestion,
  maxFileBytes,
  projectForm,
  validateQuestions,
  type Answers,
  type BalanceChange,
  type CommerceOverview,
  type CommerceSaveResult,
  type FormSummary,
  type OrderLink,
  type OrderPage,
  type OrderUpdate,
  type PaymentPage,
  type Question,
  type RowPage,
  type RefundResult,
  type RetentionDays,
  type StaffClient,
  type StaffOrder,
  type StaffPayment,
  type WorkflowDetail,
} from "@pakshi/staff";

export async function previewChoices(staff: StaffClient, form: FormSummary) {
  const draft = await staff.forms("draft", { form: form.id });
  if (!draft) return;
  const answers: Answers = {};
  for (const question of draft.questions) {
    if (question.control !== "multiChoice") continue;
    question.options.push("mon");
    question.translations ??= {};
    question.translations.fr = { optionLabels: { mon: "Lundi" } };
    answers[question.id] = ["mon"];
  }
  const problems = validateQuestions(form, draft.questions);
  if (problems.size) return problems;
  const preview = projectForm(draft.questions, answers, "fr");
  const first: Question[] | undefined = preview.steps[0]?.questions;
  return first;
}

export const waiver: Question = {
  id: "waiver",
  control: "file",
  label: "Signed waiver",
  accept: [...fileTypes],
  maxBytes: maxFileBytes,
};

export async function reviewSubmission(staff: StaffClient, receipt: string) {
  const submission = await staff.forms("open", { receipt });
  if (!submission) return;
  const { questions, answers, locale, attachments } = submission;
  return questions.map((question) => ({
    label: localizeQuestion(question, locale).label,
    answer: Object.hasOwn(attachments, question.id)
      ? staff.moduleUrl("forms", "attachment", { receipt, question: question.id })
      : answers[question.id],
  }));
}

export function exportUnread(staff: StaffClient, form: string, q: string): string {
  return staff.moduleUrl("forms", "export", { form, status: "unread", q });
}

export async function updateRetention(staff: StaffClient, form: string, days: RetentionDays) {
  const current = await staff.forms("retention", { form });
  if (current) await staff.forms("setRetention", { form, days, previous: current.days });
}

export async function deleteSubmission(staff: StaffClient, receipt: string): Promise<boolean> {
  return (await staff.forms("delete", { receipt })).deleted;
}

/** Finds a page the way any staff app can, without knowing which module offers it. */
export async function confirmBooking(staff: StaffClient, cursor?: string) {
  const entries = await staff.studio("entries", null);
  const places = entries.flatMap((entry) => (entry.type === "group" ? entry.entries : [entry]));
  const bookings = places.find((place) => place.type === "page" && place.name === "bookings");
  if (bookings?.type !== "page") return;
  const page = staff.page(bookings.module, bookings.name);
  const { items }: RowPage = await page("list", {
    where: { status: "new" },
    ...(cursor && { cursor }),
  });
  const [booking] = items;
  if (!booking) return;
  const { id, version = "" } = booking;
  const confirmed = await page("run.confirm", {
    id,
    version,
    key: crypto.randomUUID(),
    input: { day: "2027-03-04" },
  });
  if (confirmed.status === "refused") return confirmed.message;
  // @ts-expect-error A change says which row it is for.
  await page("update", { changes: { status: "new" } });
  // @ts-expect-error A page has no such operation.
  await page("erase", { id });
  return confirmed.status;
}

interface Kennel {
  handlers?: {
    staff: {
      release: { input?: (input: { stay: string }) => void; output?: { released: boolean } };
    };
  };
}

export async function releaseDog(staff: StaffClient, stay: string): Promise<boolean> {
  const kennel = staff.module<Kennel>("kennel");
  // @ts-expect-error The module's own types check what a staff app sends.
  await kennel("release", { dog: stay });
  return (await kennel("release", { stay })).released;
}

export async function receiveStock({ commerce }: StaffClient, idempotencyKey: string) {
  const shop: CommerceOverview = await commerce("overview", null);
  const item = shop.stock[0];
  if (!item) return;
  const { variantId, revision } = item;
  const saved: CommerceSaveResult = await commerce("adjustStock", {
    variantId,
    revision,
    delta: 3,
    reason: "Delivery",
    idempotencyKey,
  });
  if (saved.status !== "saved") return saved.status;
  const changes: readonly BalanceChange[] = await commerce("stockChanges", { variantId });
  return { revision: saved.revision, changes };
}

export async function dispatchOrder({ orders }: StaffClient) {
  const page: OrderPage = await orders("list", { status: "packed", limit: 1 });
  const item = page.items[0];
  if (!item) return;
  const { orderId } = item;
  const current: StaffOrder | null = await orders("get", { orderId });
  if (current?.terms.delivery.kind !== "shipping") return;
  const update: OrderUpdate = await orders("update", {
    orderId,
    revision: current.revision,
    action: "dispatch",
    tracking: "parcel-1",
  });
  if (update.status !== "updated") return update.status;
  const link: OrderLink | null = await orders("issueLink", { orderId });
  return link?.url;
}

export async function refund({ payments }: StaffClient, q: string) {
  const page: PaymentPage = await payments("list", { q, status: "paid" });
  const item = page.items[0];
  if (!item) return;
  const { checkoutId } = item;
  const payment: StaffPayment | null = await payments("get", { checkoutId });
  if (!payment?.balance.nextKey) return;
  const result: RefundResult = await payments("refund", {
    checkoutId,
    idempotencyKey: payment.balance.nextKey,
    amount: payment.amount - payment.balance.refunded,
  });
  if (result.status === "succeeded") return result.refunded;
  return result.status;
}

export async function invalidShopRequests({ commerce, orders, payments }: StaffClient) {
  // @ts-expect-error A stock adjustment needs the reviewed revision.
  await commerce("adjustStock", {
    variantId: "map",
    delta: 1,
    reason: "Count",
    idempotencyKey: "count",
  });
  // @ts-expect-error A return needs line quantities.
  await orders("update", { orderId: "order", revision: "rev", action: "return" });
  await payments("refund", {
    checkoutId: "checkout",
    amount: 100,
    idempotencyKey: "r",
    // @ts-expect-error Only Payments can verify an amount as refunded.
    refunded: 100,
  });
}

export async function approveOldest({ workflows }: StaffClient, before?: string) {
  const { runs } = await workflows.list({ state: "open", ...(before && { before }) });
  const oldest = runs.at(-1);
  if (!oldest) return;
  const run: WorkflowDetail = await workflows.get(oldest.id);
  if (run.signals.some(({ type }) => type === "staff-decision")) return run.output;
  // @ts-expect-error A signal needs an event type.
  await workflows.signal(run.id, { payload: { approved: true } });
  return workflows.signal(run.id, { type: "staff-decision", payload: { approved: true } });
}

interface Clinic {
  readonly collections: {
    readonly dentists: { readonly fields: { readonly name: { type: "text"; required: true } } };
    readonly appointments: {
      readonly fields: {
        readonly patient: { type: "text"; required: true };
        readonly startsAt: { type: "datetime"; required: true };
        readonly dentist: { type: "reference"; collection: "dentists" };
        readonly note: { type: "text" };
        readonly status: {
          type: "select";
          options: readonly ["booked", "cancelled"];
          required: true;
          readOnly: true;
          default: "booked";
        };
        readonly key: { type: "text"; internal: true };
      };
    };
    readonly bookedTimes: { readonly internal: true; readonly fields: {} };
  };
}

export async function book(staff: StaffClient<Clinic>, dentist: string) {
  const appointments = staff.page("data", "appointments");
  const values = { patient: "Asha", startsAt: "2027-03-01T09:00:00.000Z", dentist };
  const added = await appointments("create", { key: "first-call", values });
  if (added.status !== "saved") return added.status;
  const { id, version, note, startsAt } = added.row;
  const moment: string = startsAt;
  const text: string | undefined = note;
  await appointments("update", { id, version, changes: { note: null } });
  const { items } = await appointments("list", { where: { status: "booked" } });
  const chosen: (string | null)[] = items.map((row) => row.dentist);
  const states: ("booked" | "cancelled")[] = items.map(({ status }) => status);

  // @ts-expect-error A new appointment needs a time.
  await appointments("create", { key: "second-call", values: { patient: "Asha" } });
  // @ts-expect-error Only the site's code changes the status.
  await appointments("update", { id, version, changes: { status: "cancelled" } });
  // @ts-expect-error Staff never see the key.
  items.map(({ key }) => key);
  // @ts-expect-error The site has no such records.
  staff.page("data", "patients");
  // @ts-expect-error Staff cannot see these records.
  staff.page("data", "bookedTimes");
  await staff.page("kennel", "dogs")("list", {});
  return { moment, text, chosen, states };
}
