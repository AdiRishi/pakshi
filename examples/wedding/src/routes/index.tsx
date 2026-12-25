import { createFileRoute, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";

const preferPolish = createServerFn().handler(() =>
  (getRequestHeader("accept-language") ?? "").toLowerCase().startsWith("pl"),
);

export const Route = createFileRoute("/")({
  async loader() {
    throw redirect({
      to: "/$language",
      params: { language: (await preferPolish()) ? "pl" : "en" },
    });
  },
});
