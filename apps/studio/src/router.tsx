import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Navigate,
  Outlet,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod/mini";

import { activitySections, type ActivitySection } from "./activity/sections.ts";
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
import { RecordsPage } from "./records/records-page.tsx";
import { useSession } from "./session.ts";
import { areasFor, type Area } from "./shell/areas.ts";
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

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: Home,
});

const inboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/inbox",
  validateSearch: z.object({
    q: z.catch(z.optional(z.string()), undefined),
    form: z.catch(z.optional(z.string()), undefined),
    status: z.catch(z.optional(z.enum(["unread", "archived", "all"])), undefined),
  }),
  component: () => (
    <Allow area="inbox">
      <InboxPage />
    </Allow>
  ),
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
  component: () => (
    <Allow area="orders">
      <OrdersPage />
    </Allow>
  ),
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
  component: () => (
    <Allow area="payments">
      <PaymentsPage />
    </Allow>
  ),
});

const paymentRoute = createRoute({
  getParentRoute: () => paymentsRoute,
  path: "$checkout",
  component: PaymentDetailPage,
});

const storeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/store",
  component: () => (
    <Allow area="store">
      <Outlet />
    </Allow>
  ),
});

const storeHomeRoute = createRoute({
  getParentRoute: () => storeRoute,
  path: "/",
  component: () => <Navigate to="/store/products" replace />,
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
  component: () => (
    <Allow area="forms">
      <FormsPage />
    </Allow>
  ),
});

const formRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/forms/$form",
  component: () => (
    <Allow area="forms">
      <FormEditorPage />
    </Allow>
  ),
});

const recordsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/records",
  component: () => (
    <Allow area="records">
      <RecordsPage />
    </Allow>
  ),
});

const recordCollectionRoute = createRoute({
  getParentRoute: () => recordsRoute,
  path: "$collection",
});

const contentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/content",
  component: () => (
    <Allow area="content">
      <ContentPage />
    </Allow>
  ),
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

const imagesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/images",
  validateSearch: z.object({
    q: z.catch(z.optional(z.string()), undefined),
    folder: z.catch(z.optional(z.string()), undefined),
    archived: z.catch(z.optional(z.boolean()), undefined),
  }),
  component: () => (
    <Allow area="images">
      <LibraryPage />
    </Allow>
  ),
});

const imageRoute = createRoute({
  getParentRoute: () => imagesRoute,
  path: "$image",
  component: ImageDialog,
});

const activityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/activity",
});

const activityHomeRoute = createRoute({
  getParentRoute: () => activityRoute,
  path: "/",
  component: ActivityHome,
});

const jobsRoute = createRoute({
  getParentRoute: () => activityRoute,
  path: "jobs",
  validateSearch: z.object({
    status: z.catch(z.optional(z.enum(["pending", "paused", "failed", "sent"])), undefined),
  }),
  component: () => (
    <AllowActivity section="jobs">
      <JobsPage />
    </AllowActivity>
  ),
});

const workflowsRoute = createRoute({
  getParentRoute: () => activityRoute,
  path: "workflows",
  validateSearch: z.object({
    state: z.catch(z.optional(z.enum(["open", "ended"])), undefined),
  }),
  component: () => (
    <AllowActivity section="workflows">
      <WorkflowsPage />
    </AllowActivity>
  ),
});

const runRoute = createRoute({
  getParentRoute: () => workflowsRoute,
  path: "$run",
  component: RunPage,
});

const teamRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/team",
  component: () => (
    <Allow area="team">
      <TeamPage />
    </Allow>
  ),
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  inboxRoute.addChildren([submissionRoute]),
  ordersRoute.addChildren([orderRoute]),
  paymentsRoute.addChildren([paymentRoute]),
  storeRoute.addChildren([
    storeHomeRoute,
    productsRoute,
    productRoute,
    stockRoute,
    regionsRoute,
    discountsRoute,
    giftCardsRoute,
  ]),
  recordsRoute.addChildren([recordCollectionRoute]),
  contentRoute.addChildren([collectionRoute.addChildren([entriesRoute, entryRoute])]),
  imagesRoute.addChildren([imageRoute]),
  formsRoute,
  formRoute,
  activityRoute.addChildren([activityHomeRoute, jobsRoute, workflowsRoute.addChildren([runRoute])]),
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

function Allow({ area, children }: { area: Area["label"]; children: ReactNode }) {
  const { t } = useTranslation();
  const session = useSession();
  if (areasFor(session).some(({ label }) => label === area)) return children;
  return <Empty title={t("shell.areaDenied")} help={t("shell.noAccessHelp")} />;
}

function AllowActivity({
  section,
  children,
}: {
  section: ActivitySection["label"];
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const session = useSession();
  if (activitySections(session).some(({ label }) => label === section)) return children;
  return <Empty title={t("shell.areaDenied")} help={t("activity.unavailable")} />;
}

function ActivityHome() {
  const { t } = useTranslation();
  const [section] = activitySections(useSession());
  if (section) return <Navigate to={section.to} replace />;
  return <Empty title={t("shell.areaDenied")} help={t("activity.unavailable")} />;
}

function Home() {
  const { t } = useTranslation();
  const session = useSession();
  const [area] = areasFor(session);
  if (area) return <Navigate to={area.to} replace />;
  return <Empty title={t("shell.noAccess")} help={t("shell.noAccessHelp")} />;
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
