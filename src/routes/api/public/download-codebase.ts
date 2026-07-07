import { createFileRoute } from "@tanstack/react-router";
import fs from "fs";
import path from "path";
import JSZip from "jszip";

const ROOT_FILES = [
  ".gitignore",
  ".prettierignore",
  ".prettierrc",
  "AGENTS.md",
  "bunfig.toml",
  "components.json",
  "eslint.config.js",
  "package.json",
  "tsconfig.json",
  "vite.config.ts",
];

async function walkDir(dir: string): Promise<string[]> {
  const entries: string[] = [];
  const items = await fs.promises.readdir(dir, { withFileTypes: true });
  for (const item of items) {
    const fullPath = path.join(dir, item.name);
    if (item.isDirectory()) {
      const sub = await walkDir(fullPath);
      entries.push(...sub);
    } else {
      entries.push(fullPath);
    }
  }
  return entries;
}

export const Route = createFileRoute("/api/public/download-codebase")({
  server: {
    handlers: {
      GET: async () => {
        const zip = new JSZip();

        // Add root files
        for (const file of ROOT_FILES) {
          try {
            const content = await fs.promises.readFile(file, "utf-8");
            zip.file(file, content);
          } catch {
            // skip missing files
          }
        }

        // Recursively add src/
        const srcFiles = await walkDir("src");
        for (const filePath of srcFiles) {
          const content = await fs.promises.readFile(filePath, "utf-8");
          zip.file(filePath, content);
        }

        const buffer = await zip.generateAsync({ type: "nodebuffer" });

        return new Response(new Uint8Array(buffer), {
          headers: {
            "Content-Type": "application/zip",
            "Content-Disposition": 'attachment; filename="scholar-verify-codebase.zip"',
          },
        });
      },
    },
  },
});
