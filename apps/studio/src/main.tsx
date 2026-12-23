import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app.tsx";
import { takeInvitation } from "./auth/invitation.ts";
import { startTranslations } from "./i18n/index.ts";

import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element.");

const invitation = takeInvitation();

await startTranslations();
createRoot(root).render(
  <StrictMode>
    <App invitation={invitation} />
  </StrictMode>,
);
