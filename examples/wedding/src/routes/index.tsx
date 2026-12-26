import { createFileRoute, redirect } from "@tanstack/react-router";

import { prefersPolish } from "../calls";

export const Route = createFileRoute("/")({
  async loader() {
    throw redirect({
      to: "/$language",
      params: { language: (await prefersPolish()) ? "pl" : "en" },
    });
  },
});
