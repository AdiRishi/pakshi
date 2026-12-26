import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app.tsx";
import { startTranslations } from "./i18n/index.ts";
import { takeRoleFromAddress } from "./shell/looked-at.ts";

import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element.");

takeRoleFromAddress();
await startTranslations();
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
