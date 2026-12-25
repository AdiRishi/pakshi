import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app.tsx";
import { startTranslations } from "./i18n/index.ts";
import { applyTheme, readTheme } from "./theme.ts";

import "./styles.css";

// A new version of Studio has other files, and this page still asks for the old ones.
window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  location.reload();
});

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element.");

applyTheme(readTheme());
await startTranslations();
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
