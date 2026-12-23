import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Navigate,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod/mini";

import { Button } from "./components/button.tsx";
import { Empty } from "./components/states.tsx";
import { CollectionPage } from "./content/collection-page.tsx";
import { ContentPage } from "./content/content-page.tsx";
import { FormsPage } from "./forms/forms-page.tsx";
import { InboxPage } from "./inbox/inbox-page.tsx";
import { SubmissionPage } from "./inbox/submission.tsx";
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
  recordsRoute.addChildren([recordCollectionRoute]),
  contentRoute.addChildren([collectionRoute.addChildren([entriesRoute, entryRoute])]),
  imagesRoute.addChildren([imageRoute]),
  formsRoute,
  formRoute,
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
