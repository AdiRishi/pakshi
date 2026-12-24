import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { z } from "zod/mini";

import { Button } from "./components/button.tsx";
import { Empty } from "./components/states.tsx";
import { CollectionPage } from "./content/collection-page.tsx";
import { ContentPage } from "./content/content-page.tsx";
import { FormsPage } from "./forms/forms-page.tsx";
import { InboxPage } from "./inbox/inbox-page.tsx";
import { SubmissionPage } from "./inbox/submission.tsx";
import { OrderDetailPage } from "./orders/order-page.tsx";
import { OrdersPage, PaymentsPage } from "./orders/orders-page.tsx";
import { PaymentDetailPage } from "./orders/payment-page.tsx";
import { paymentStatuses, statuses } from "./orders/workflow.ts";
import { ModulePage } from "./pages/page.tsx";
import { PageView } from "./pages/view.ts";
import { Shell } from "./shell/shell.tsx";

const FormEditorPage = lazyRouteComponent(
  () => import("./forms/editor-page.tsx"),
  "FormEditorPage",
);
const EntryPage = lazyRouteComponent(() => import("./content/entry-page.tsx"), "EntryPage");
const LibraryPage = lazyRouteComponent(() => import("./images/library-page.tsx"), "LibraryPage");
const ImageDialog = lazyRouteComponent(() => import("./images/image-dialog.tsx"), "ImageDialog");
const ProductsPage = lazyRouteComponent(() => import("./store/products-page.tsx"), "ProductsPage");
const ProductPage = lazyRouteComponent(() => import("./store/product-page.tsx"), "ProductPage");
const CategoriesPage = lazyRouteComponent(
  () => import("./store/categories-page.tsx"),
  "CategoriesPage",
);
const StockPage = lazyRouteComponent(() => import("./store/stock-page.tsx"), "StockPage");
const RegionsPage = lazyRouteComponent(() => import("./store/regions-page.tsx"), "RegionsPage");
const DiscountsPage = lazyRouteComponent(
  () => import("./store/discounts-page.tsx"),
  "DiscountsPage",
);
const GiftCardsPage = lazyRouteComponent(
  () => import("./store/gift-cards-page.tsx"),
  "GiftCardsPage",
);
const JobsPage = lazyRouteComponent(() => import("./activity/jobs-page.tsx"), "JobsPage");
const WorkflowsPage = lazyRouteComponent(
  () => import("./activity/workflows-page.tsx"),
  "WorkflowsPage",
);
const RunPage = lazyRouteComponent(() => import("./activity/run-page.tsx"), "RunPage");
const TeamPage = lazyRouteComponent(() => import("./team/team-page.tsx"), "TeamPage");

const rootRoute = createRootRoute({
  component: Shell,
  notFoundComponent: NotFound,
  errorComponent: Crash,
});

const inboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/inbox",
  validateSearch: z.object({
    q: z.catch(z.optional(z.string()), undefined),
    form: z.catch(z.optional(z.string()), undefined),
    status: z.catch(z.optional(z.enum(["unread", "archived", "all"])), undefined),
  }),
  component: InboxPage,
});

const submissionRoute = createRoute({
  getParentRoute: () => inboxRoute,
  path: "$receipt",
  component: SubmissionPage,
});

const ordersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/orders",
  validateSearch: z.object({
    q: z.catch(z.optional(z.string()), undefined),
    status: z.catch(z.optional(z.enum(statuses)), undefined),
  }),
  component: OrdersPage,
});

const orderRoute = createRoute({
  getParentRoute: () => ordersRoute,
  path: "$order",
  component: OrderDetailPage,
});

const paymentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/payments",
  validateSearch: z.object({
    q: z.catch(z.optional(z.string()), undefined),
    status: z.catch(z.optional(z.enum(paymentStatuses)), undefined),
  }),
  component: PaymentsPage,
});

const paymentRoute = createRoute({
  getParentRoute: () => paymentsRoute,
  path: "$checkout",
  component: PaymentDetailPage,
});

const storeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/store",
});

const productsRoute = createRoute({
  getParentRoute: () => storeRoute,
  path: "products",
  component: ProductsPage,
});

const productRoute = createRoute({
  getParentRoute: () => storeRoute,
  path: "products/$product",
  component: ProductPage,
});

const categoriesRoute = createRoute({
  getParentRoute: () => storeRoute,
  path: "categories",
  component: CategoriesPage,
});

const stockRoute = createRoute({
  getParentRoute: () => storeRoute,
  path: "stock",
  component: StockPage,
});

const regionsRoute = createRoute({
  getParentRoute: () => storeRoute,
  path: "regions",
  component: RegionsPage,
});

const discountsRoute = createRoute({
  getParentRoute: () => storeRoute,
  path: "discounts",
  component: DiscountsPage,
});

const giftCardsRoute = createRoute({
  getParentRoute: () => storeRoute,
  path: "gift-cards",
  component: GiftCardsPage,
});

const formsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/forms",
  component: FormsPage,
});

const formRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/forms/$form",
  component: FormEditorPage,
});

const pageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/pages/$module/$page",
  validateSearch: PageView,
  component: ModulePage,
});

const contentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/content",
  component: ContentPage,
});

const collectionRoute = createRoute({
  getParentRoute: () => contentRoute,
  path: "$collection",
  validateSearch: z.object({
    q: z.catch(z.optional(z.string()), undefined),
    locale: z.catch(z.optional(z.string()), undefined),
  }),
});

const entriesRoute = createRoute({
  getParentRoute: () => collectionRoute,
  path: "/",
  component: CollectionPage,
});

const entryRoute = createRoute({
  getParentRoute: () => collectionRoute,
  path: "$entry",
  component: EntryPage,
});

const filesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/files",
  validateSearch: z.object({
    q: z.catch(z.optional(z.string()), undefined),
    folder: z.catch(z.optional(z.string()), undefined),
    archived: z.catch(z.optional(z.boolean()), undefined),
    kind: z.catch(z.optional(z.enum(["images", "pdf", "audio", "video", "private"])), undefined),
  }),
  component: LibraryPage,
});

const fileRoute = createRoute({
  getParentRoute: () => filesRoute,
  path: "$file",
  component: ImageDialog,
});

const activityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/activity",
});

const jobsRoute = createRoute({
  getParentRoute: () => activityRoute,
  path: "jobs",
  component: JobsPage,
});

const workflowsRoute = createRoute({
  getParentRoute: () => activityRoute,
  path: "workflows",
  validateSearch: z.object({
    state: z.catch(z.optional(z.enum(["open", "ended"])), undefined),
  }),
  component: WorkflowsPage,
});

const runRoute = createRoute({
  getParentRoute: () => workflowsRoute,
  path: "$run",
  component: RunPage,
});

const teamRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/team",
  component: TeamPage,
});

const routeTree = rootRoute.addChildren([
  inboxRoute.addChildren([submissionRoute]),
  ordersRoute.addChildren([orderRoute]),
  paymentsRoute.addChildren([paymentRoute]),
  storeRoute.addChildren([
    productsRoute,
    productRoute,
    categoriesRoute,
    stockRoute,
    regionsRoute,
    discountsRoute,
    giftCardsRoute,
  ]),
  pageRoute,
  contentRoute.addChildren([collectionRoute.addChildren([entriesRoute, entryRoute])]),
  filesRoute.addChildren([fileRoute]),
  formsRoute,
  formRoute,
  activityRoute.addChildren([jobsRoute, workflowsRoute.addChildren([runRoute])]),
  teamRoute,
]);

export function createStudioRouter() {
  return createRouter({ routeTree, history: createHashHistory() });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createStudioRouter>;
  }
}

function NotFound() {
  const { t } = useTranslation();
  return <Empty title={t("error.notFound")} />;
}

function Crash({ error }: ErrorComponentProps) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="m-2 min-h-dvh rounded-xl bg-white">
      <Empty title={t("error.crash")} help={t("error.crashHelp")}>
        <Button variant="primary" onClick={() => location.reload()}>
          {t("error.reload")}
        </Button>
        <pre className="text-muted mt-6 text-xs wrap-anywhere whitespace-pre-wrap">
          {String(error)}
        </pre>
      </Empty>
    </div>
  );
}
