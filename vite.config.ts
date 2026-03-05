import { defineConfig } from "vite";
import { resolve } from "path";

export default defineConfig(({ command }) => {
  if (command === "build") {
    return {
      build: {
        lib: {
          entry: resolve(__dirname, "src/index.ts"),
          name: "MedViewer",
          fileName: "med-viewer",
          formats: ["es"],
        },
        rollupOptions: {
          external: ["three"],
          output: {
            globals: {
              three: "THREE",
            },
          },
        },
      },
    };
  }

  // Dev mode serves the demo page
  return {
    root: "demo",
    server: {
      fs: {
        // Allow serving files from testdata for development
        allow: [".."],
      },
    },
  };
});
