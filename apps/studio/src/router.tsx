import type { Permission } from "@pakshi/staff";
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

import { can } from "./api.ts";
import { Button } from "./components/button.tsx";
import { Empty } from "./components/states.tsx";
import { FormsPage } from "./forms/forms-page.tsx";
import { InboxPage } from "./inbox/inbox-page.tsx";
import { SubmissionPage } from "./inbox/submission.tsx";
import { useSession } from "./session.ts";
import { areas } from "./shell/areas.ts";
import { Shell } from "./shell/shell.tsx";

const FormEditorPage = lazyRouteComponent(
  () => import("./forms/editor-page.tsx"),
  "FormEditorPage",
);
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
    <Allow any={["inbox.read"]}>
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
    <Allow any={["forms.edit", "forms.publish"]}>
      <FormsPage />
    </Allow>
  ),
});

const formRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/forms/$form",
  component: () => (
    <Allow any={["forms.edit", "forms.publish"]}>
      <FormEditorPage />
    </Allow>
  ),
});

const teamRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/team",
  component: () => (
    <Allow any={["team.manage"]}>
      <TeamPage />
    </Allow>
  ),
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  inboxRoute.addChildren([submissionRoute]),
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

function Allow({ any, children }: { any: Permission[]; children: ReactNode }) {
  const { t } = useTranslation();
  const session = useSession();
  if (can(session, ...any)) return children;
  return <Empty title={t("shell.areaDenied")} help={t("shell.noAccessHelp")} />;
}

function Home() {
  const { t } = useTranslation();
  const session = useSession();
  const area = areas.find(({ any }) => can(session, ...any));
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
