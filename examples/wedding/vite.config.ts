import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { pakshi } from "pakshi/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [pakshi(), tanstackStart(), react(), tailwindcss()] });
