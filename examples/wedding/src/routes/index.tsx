import { createFileRoute, redirect } from "@tanstack/react-router";

import { readLanguage } from "../calls";

export const Route = createFileRoute("/")({
  async loader() {
    throw redirect({
      to: "/$language",
      params: { language: await readLanguage() },
    });
  },
});
