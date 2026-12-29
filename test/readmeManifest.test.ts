import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
const readme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");

function bareTitle(title: string): string {
  return title.replace(/^NeuralDash:\s*/, "");
}

describe("README documents the manifest", () => {
  it("names every configuration setting", () => {
    const missing = Object.keys(pkg.contributes.configuration.properties).filter(
      (key) => !readme.includes(`\`${key}\``),
    );
    assert.deepEqual(missing, []);
  });

  it("names every command title", () => {
    const missing = (pkg.contributes.commands as Array<{ title: string }>)
      .map((c) => bareTitle(c.title))
      .filter((title) => !readme.includes(title));
    assert.deepEqual(missing, []);
  });
});
