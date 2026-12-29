import { createInterface } from "node:readline";

const allowedRootFiles = new Set(["package.json", "README.md", "CHANGELOG.md", "LICENSE", "LICENSE.txt"]);
const allowedMedia = new Set(["media/icon.png", "media/icon.svg"]);
const included = new Set();
const invalid = [];
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });

for await (const entry of input) {
  const path = entry.trim().replaceAll("\\", "/").replace(/^\.\//, "");
  if (!path) continue;
  included.add(path);
  if (allowedRootFiles.has(path) || allowedMedia.has(path) || path === "data/scores.json" || path === "data/models-registry.json" || /^out\/src\/.+\.js$/.test(path) || /^node_modules\//.test(path)) continue;
  invalid.push(path);
}

const missing = ["package.json", "out/src/extension.js"].filter((path) => !included.has(path));
if (included.size === 0) invalid.push("(empty package file list)");
if (missing.length) invalid.push(...missing.map((path) => `(missing ${path})`));
if (invalid.length) {
  process.stderr.write(`Unexpected package files: ${invalid.join(", ")}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write("Package file allowlist passed.\n");
}
