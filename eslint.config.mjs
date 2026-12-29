import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

const files = ["src/**/*.ts", "test/**/*.ts"];
const blockedModules = ["child_process", "node:child_process", "vm", "node:vm", "worker_threads", "node:worker_threads"];
const marketplaceMessage = "Marketplace scanner hygiene: dynamic execution and computed runtime module paths are forbidden.";
const blockedSyntax = [
  ...blockedModules.map((module) => ({
    selector: `CallExpression[callee.name='require'][arguments.0.value='${module}']`,
    message: `Importing ${module} is forbidden.`,
  })),
  ...blockedModules.map((module) => ({
    selector: `ImportExpression[source.value='${module}']`,
    message: `Importing ${module} is forbidden.`,
  })),
  { selector: "CallExpression[callee.name='require']:not([arguments.0.type='Literal'])", message: marketplaceMessage },
  { selector: "CallExpression[callee.type='MemberExpression'][callee.property.name='require']", message: marketplaceMessage },
  { selector: "CallExpression[callee.type='MemberExpression'][callee.property.value='require']", message: marketplaceMessage },
  { selector: "ImportExpression:not([source.type='Literal'])", message: marketplaceMessage },
];

export default defineConfig(
  {
    ignores: ["out/**", "node_modules/**", "video/**", ".scratch/**", "scripts/**", "*.vsix"],
  },
  {
    ...js.configs.recommended,
    files,
  },
  ...tseslint.configs.recommended.map((config) => ({ ...config, files })),
  {
    files,
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": ["error", {
        ignoreVoid: true,
        allowForKnownSafeCalls: [{
          from: "package",
          package: "node:test",
          name: ["describe", "it", "test", "suite", "before", "after", "beforeEach", "afterEach"],
        }],
      }],
      "@typescript-eslint/no-unused-vars": "warn",
      "no-irregular-whitespace": "warn",
      "no-useless-assignment": "warn",
      "no-restricted-imports": ["error", { paths: blockedModules }],
      "no-eval": ["error", { allowIndirect: false }],
      "no-new-func": "error",
      "@typescript-eslint/no-implied-eval": "error",
      "no-restricted-syntax": ["error", ...blockedSyntax],
      "@typescript-eslint/no-misused-promises": "error",
    },
  },
  {
    files: ["src/core/**/*.ts"],
    rules: {
      "no-restricted-imports": "off",
      "@typescript-eslint/no-restricted-imports": ["error", {
        paths: ["vscode", ...blockedModules].map((name) => ({ name, message: "Importing this module is forbidden." })),
        patterns: [{ group: ["vscode/*"], message: "Core purity rule: src/core must remain VS Code-free." }],
      }],
      "no-restricted-syntax": ["error", ...blockedSyntax,
        { selector: "ImportExpression[source.value=/^vscode(\\/|$)/]", message: "Core purity rule: src/core must remain VS Code-free." },
      ],
    },
  },
);
