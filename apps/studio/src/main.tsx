import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app.tsx";
import { takeAuthLink } from "./auth/link.ts";
import { startTranslations } from "./i18n/index.ts";

import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element.");

const link = takeAuthLink();

await startTranslations();
createRoot(root).render(
  <StrictMode>
    <App link={link} />
  </StrictMode>,
);
