import { defineConfig } from "vite";
import { gui } from "@opencode/plugin/gui/vite";
import { buildFileIcons } from "./build-icons";

const icons = "virtual:flattree-icons";

// The GUI export in package.json points to this bundle at the package root.
export default defineConfig({
  plugins: [gui({ outFile: "gui-experimental.cjs" }), {
    name: "flattree-icons",
    resolveId: (id) => id === icons ? `\0${id}` : undefined,
    load: (id) => id === `\0${icons}` ? `export default ${JSON.stringify(buildFileIcons())}` : undefined,
  }],
});
