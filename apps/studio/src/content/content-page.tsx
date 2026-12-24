import { useQuery } from "@tanstack/react-query";
import { Outlet } from "@tanstack/react-router";

import { contentQuery } from "../api.ts";
import { Loading, LoadFailed } from "../components/states.tsx";
import { ConfigProvider } from "./data.ts";

export function ContentPage() {
  const config = useQuery(contentQuery);

  if (config.data === undefined) {
    if (!config.isError) return <Loading rows={6} />;
    return <LoadFailed error={config.error} retry={() => config.refetch()} />;
  }
  return (
    <ConfigProvider value={config.data}>
      <Outlet />
    </ConfigProvider>
  );
}
