import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    tailwindcss(),
    tanstackStart(),
    nitro({
      preset:
        process.env.YOMU_LOCAL_WEB === "1" ? "node-middleware" : "node-server",
      serveStatic: process.env.YOMU_LOCAL_WEB === "1" ? true : undefined,
    }),
    react(),
  ],
  resolve: { tsconfigPaths: true },
  server: {
    fs: { allow: [".", "../../prototype/images", "../../packages/clients"] },
    port: 3000,
    proxy: { "/v1": "http://127.0.0.1:4318" },
  },
});
