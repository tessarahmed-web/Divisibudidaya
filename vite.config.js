import { defineConfig } from "vite";
import { simulationSource } from "./simulation-build.js";

export default defineConfig({
  plugins: [{
    name: "budidaya-simulation",
    resolveId(id) { if (id === "virtual:simulation") return "\0virtual:simulation"; },
    load(id) {
      if (id !== "\0virtual:simulation") return;
      this.addWatchFile("apps-script/Code.gs");
      this.addWatchFile("simulation-adapter.js");
      return simulationSource();
    },
  }],
  build: { outDir: "dist", emptyOutDir: true },
});
