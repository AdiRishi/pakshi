import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { pakshi } from "pakshi/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [pakshi(), tanstackStart(), react()],
  // The proof builds the site several times, and each build says which one it is.
  define: { __EDITION__: JSON.stringify(process.env.EDITION ?? "one") },
});
