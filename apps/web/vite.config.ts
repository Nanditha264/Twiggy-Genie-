import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ command, mode }) => {
  // Load only browser-safe VITE_* vars and WEB_PORT (never backend secrets or NODE_ENV).
  const env = loadEnv(mode, "../../", ["VITE_", "WEB_PORT"]);
  const webPort = Number(env.WEB_PORT) || 5173;
  const isProductionBuild = command === "build" && mode === "production";

  return {
    plugins: [react(), tailwindcss()],
    envDir: "../../",
    envPrefix: "VITE_",
    // Ensure root .env's NODE_ENV=development never forces a dev React bundle during production build.
    define: isProductionBuild
      ? { "process.env.NODE_ENV": JSON.stringify("production") }
      : undefined,
    server: {
      port: webPort,
      strictPort: true,
    },
    preview: {
      port: webPort,
    },
  };
});
