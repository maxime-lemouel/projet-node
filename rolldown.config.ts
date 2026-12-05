import { defineConfig } from "rolldown";
import run from "@rollup/plugin-run";

const isDev = Boolean(process.env["ROLLDOWN_WATCH"]);

export default defineConfig({
  platform: "node",
  input: "src/tp.ts",
  plugins: [
    isDev && run(),
  ],
  output: {
    file: "dist/tp.js",
  },
});
