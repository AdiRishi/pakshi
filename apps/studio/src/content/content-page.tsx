import { useQuery } from "@tanstack/react-query";
import { Navigate, Outlet, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { contentQuery } from "../api.ts";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { ConfigProvider } from "./data.ts";

export function ContentPage() {
  const { t } = useTranslation();
  const { collection } = useParams({ strict: false });
  const config = useQuery(contentQuery);

  if (config.data === undefined) {
    if (!config.isError) return <Loading rows={6} />;
    return <LoadFailed error={config.error} retry={() => config.refetch()} />;
  }
  const [first] = Object.keys(config.data?.collections ?? {});
  if (!config.data || first === undefined) {
    return <Empty title={t("content.none")} help={t("content.noneHelp")} />;
  }
  if (collection === undefined) {
    return <Navigate to="/content/$collection" params={{ collection: first }} replace />;
  }
  return (
    <ConfigProvider value={config.data}>
      <Outlet />
    </ConfigProvider>
  );
}
