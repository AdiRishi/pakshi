import { readDeclaration, type Entry } from "./read-types.ts";

interface Section {
  readonly title: string;
  /** The guide that explains it. */
  readonly guide: string;
  /** What to read from each file, with the heading that a reader understands. */
  readonly from: { readonly [file: string]: { readonly [name: string]: string } };
}

const sections: readonly Section[] = [
  {
    title: "`defineSite(definition)`",
    guide: "start",
    from: { "src/definition/site-definition.ts": { SiteDefinition: "The definition" } },
  },
  {
    title: "Collections",
    guide: "what-to-use",
    from: {
      "../module/src/site/collections.ts": {
        content: "`content(options)`",
        single: "`single(options)`",
        records: "`records(options)`",
        form: "`form(options)`",
      },
    },
  },
  {
    title: "Fields",
    guide: "content",
    from: {
      "../module/src/site/fields.ts": {
        FieldFunctions: "`field`",
        Common: "Options that almost every field takes",
      },
    },
  },
  {
    title: "The site",
    guide: "pages",
    from: {
      "src/site.ts": {
        Site: "`site`, for the visitor",
        System: "`site.system`, for the business",
        Parts: "What both have",
      },
    },
  },
  {
    title: "`site.data.<name>`",
    guide: "records",
    from: {
      "src/data/reads.ts": {
        Reads: "Read any collection",
        One: "Options of every read",
        InCurrency: "The currency of every read",
        Filtered: "Options of `list`, `all` and `count`",
        Sorted: "Options of `list` and `all`",
        Paged: "Options of `list`",
        Page: "What `list` returns",
      },
      "src/data/client-types.ts": {
        SingleClient: "Read a `single()`",
        Writes: "Change records and forms",
        Condition: "Options of `update` and `delete`",
        RecordsClient: "How much is left",
        BatchWrites: "In `site.batch`",
      },
    },
  },
  {
    title: "What a read brings, beside the fields",
    guide: "content",
    from: {
      "../module/src/site/entries.ts": {
        Saved: "Every record",
        Paid: "Every record of `records()`",
        Published: "Every entry of `content()` and `single()`",
        OnPage: "Every entry with a `path`",
        Seo: "`entry.seo`",
      },
      "../module/src/site/values.ts": {
        ImageValue: "A picture",
        FileValue: "A file",
        RichTextValue: "Formatted text",
        WrittenText: "What `markdown()` and `html()` make",
        TranscriptValue: "A transcript",
        Address: "An address",
        PrivateLink: "A private link",
      },
    },
  },
  {
    title: "Money",
    guide: "payments",
    from: {
      "../module/src/site/money.ts": {
        money: '`money(25, "GBP")`',
        MoneyFunctions: "Calculate",
        Amount: "An amount",
      },
    },
  },
  {
    title: "`site.accounts` and `site.system.accounts`",
    guide: "accounts",
    from: {
      "src/features/accounts.ts": {
        Accounts: "`site.accounts`, for the visitor",
        AccountsSystem: "`site.system.accounts`, for the business",
        Account: "An account",
      },
    },
  },
  {
    title: "`site.access` and `site.system.access`",
    guide: "access",
    from: {
      "src/features/access.ts": {
        Access: "`site.access`, for the visitor",
        AccessSystem: "`site.system.access`, for the business",
        Holder: "What `holders` brings",
        Grant: "One reason in `grants`",
      },
    },
  },
  {
    title: "`site.payments`",
    guide: "payments",
    from: {
      "src/features/payments.ts": {
        Payments: "Methods",
        Sale: "Options of every `start`",
        SellsNew: "To sell something once",
        Renews: "To sell something that renews",
        ForRecord: "To take money for a record that exists",
        PartOfRecord: "Options of `refund` for a record",
        PartOfPayment: "Options of `refund` for a payment",
        Payment: "A payment",
        Subscription: "A subscription",
        OpenBill: "An open bill",
      },
    },
  },
  {
    title: "`site.shop`",
    guide: "shop",
    from: {
      "src/features/shop.ts": {
        Shop: "`site.shop`, for the visitor",
        Goods: "What `site.system.shop` has too",
        ShopSystem: "`site.system.shop`, for the business",
        ProductBase: "A product",
        Variant: "A variant",
        Category: "A category",
        Cart: "The cart",
        Order: "An order",
      },
    },
  },
  {
    title: "`site.menus`",
    guide: "content",
    from: {
      "src/features/menus.ts": {
        Menus: "Methods",
        MenuItem: "What `get` returns, one for each entry",
        MenuLink: "What is in `items`",
      },
      "src/definition/site-definition.ts": { Menu: "One of `menus` in the definition" },
    },
  },
  {
    title: "`site.search`",
    guide: "search",
    from: {
      "src/features/search.ts": {
        Search: "Methods",
        SearchOptions: "Options",
        Found: "A result",
      },
    },
  },
  {
    title: "`site.system.email`",
    guide: "email",
    from: { "src/features/email.ts": { Email: "Methods" } },
  },
  {
    title: "Events and workflows",
    guide: "events-and-jobs",
    from: {
      "src/handlers/events.ts": {
        EventsOf: "Events for `site.on`",
        AccessChange: "What `access.started` and `access.ended` bring",
      },
      "src/handlers/workflows.ts": {
        Step: "`step` in a workflow",
        Workflow: "What `site.workflow` returns",
      },
    },
  },
  {
    title: "Refusals",
    guide: "records",
    from: {
      "src/refusal.ts": {
        refused: "`refused(error, ...codes)`",
        Refusal: "The error",
        RefusalCode: "The codes",
      },
    },
  },
  {
    title: "Queries and actions",
    guide: "actions",
    from: {
      "src/page/query.ts": { query: "`query(options)`" },
      "src/page/action.ts": { action: "`action(options)`" },
      "src/page/types.ts": {
        QueryOptions: "Options of `query`",
        ActionOptions: "Options of `action`",
        Refuse: "`refuse` in `run` of an action",
        Answer: "What an action answers",
      },
      "src/page/go.ts": { go: "`go(to)`" },
      "src/react/action-form.tsx": { ActionForm: "`<ActionForm>`" },
      "src/react/form-parts.ts": {
        FormParts: "What `<ActionForm>` and `<Form>` give to your inputs",
      },
      "src/react/use-action.ts": {
        useAction: "`useAction(action)`",
        UsedAction: "What `useAction` gives",
      },
      "src/react/use-query.ts": {
        useQuery: "`useQuery(query, input)`",
        UsedQuery: "What `useQuery` gives",
      },
    },
  },
  {
    title: "`pakshi/react`",
    guide: "pages",
    from: {
      "src/react/form.tsx": { Form: "`<Form>`" },
      "src/react/image.tsx": { Image: "`<Image>`" },
      "src/react/rich-text.tsx": { RichText: "`<RichText>`" },
      "src/react/seo-head.ts": { seoHead: "`seoHead(entry.seo)`" },
      "src/react/own-pages.tsx": {
        SignIn: "`<SignIn />`",
        Account: "`<Account />`",
        Checkout: "`<Checkout />`",
        Payment: "`<Payment />`",
      },
    },
  },
  {
    title: "`pakshi/testing`",
    guide: "testing",
    from: {
      "src/testing.ts": {
        startTestSite: "`startTestSite(site)`",
        TestSite: "The test site",
        TestVisitor: "A visitor",
      },
      "src/testing/shop.ts": { TestShop: "`local.shop`" },
    },
  },
  {
    title: "`@pakshi/module`",
    guide: "extensions",
    from: {
      "../pakshi-module/src/extension.ts": {
        defineExtension: "`defineExtension(options)`",
        Own: "`own` in `setup`, beside what `site` has",
      },
      "../pakshi-module/src/email-provider.ts": {
        defineEmailProvider: "`defineEmailProvider(provider)`",
        EmailProvider: "An email provider",
      },
      "../pakshi-module/src/payment-provider.ts": {
        definePaymentProvider: "`definePaymentProvider(provider)`",
        NewPaymentProvider: "A payment provider",
        Renewals: "`renewals`",
        Refunds: "`refunds`",
        Notices: "`notices`",
      },
      "../definition/src/wire/payment-provider.ts": {
        Checkout: "What `open`, `look` and `close` get",
        Charge: "What `renewals` get",
        Refund: "What `refunds` get",
        OpenAnswer: "What `open` answers",
        NoticeAnswer: "What `notices.read` answers",
        TakenBack: "One item of `takenBack`",
        HistoryAnswer: "What `history` answers",
      },
      "../pakshi-module/src/testing.ts": {
        testPaymentProvider:
          "`testPaymentProvider(provider, options)` from `@pakshi/module/testing`",
        ProviderTest: "Its options",
      },
      "../../modules/payments/src/provider-cases/pretend.ts": {
        PretendCompany: "The company that you pretend",
      },
    },
  },
];

/** A path such as `/${string}` has backticks of its own. */
const inCode = (text: string) => (text.includes("`") ? `\`\` ${text} \`\`` : `\`${text}\``);

function list(entries: readonly Entry[], depth = 0): string {
  const indent = "  ".repeat(depth);
  return entries
    .map(({ code, comment, inside }) => {
      const text = comment.replaceAll(/\n(?=.)/gu, `\n${indent}  `);
      const more = inside.length ? `\n${list(inside, depth + 1)}` : "";
      return `${indent}- ${inCode(code)}${text && `: ${text}`}${more}`;
    })
    .join("\n");
}

/** Every name in the SDK with its comment, as the body of a page. */
export const writeReference = () =>
  sections
    .map(({ title, guide, from }) => {
      const parts = Object.entries(from).flatMap(([file, names]) =>
        Object.entries(names).map(([name, heading]) => {
          const { comment, inside } = readDeclaration(file, name, new Set(Object.keys(names)));
          return [`### ${heading}`, comment, list(inside)].filter(Boolean).join("\n\n");
        }),
      );
      return [`## ${title}`, `[Read the guide](./${guide}.md)`, ...parts].join("\n\n");
    })
    .join("\n\n");
