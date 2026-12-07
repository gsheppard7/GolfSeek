import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const OFFLINE = JSON.stringify({
  error: "Shot simulation is offline.",
  code: "offline",
  message: "Shot simulation is offline.",
});

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8765",
        configure: (proxy) => {
          proxy.on("error", (_err, _req, res) => {
            if (!res || !("writeHead" in res) || typeof res.writeHead !== "function") return;
            if (!res.headersSent) {
              res.writeHead(502, { "Content-Type": "application/json" });
            }
            res.end(OFFLINE);
          });
        },
      },
    },
  },
});
