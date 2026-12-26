import { defineConfig } from "oxlint";
import core from "ultracite/oxlint/core";
import react from "ultracite/oxlint/react";
import tanstack from "ultracite/oxlint/tanstack";
import vitest from "ultracite/oxlint/vitest";

export default defineConfig({
  extends: [core, react, tanstack, vitest],
  jsPlugins: ["@shadcn/lint"],
  ignorePatterns: [
    ...core.ignorePatterns,
    "src/components/ui/**",
    ".output/**",
    ".tanstack/**",
    "test-results/**",
  ],
  overrides:[
    {files:["tests/**/*.spec.ts"],rules:{"vitest/consistent-test-filename":"off"}},
    // BroadcastChannel and ServiceWorker do not have window.postMessage's targetOrigin.
    {files:["src/lib/session.ts"],rules:{"unicorn/require-post-message-target-origin":"off"}},
    // Virtualizer returns an imperative instance. React Compiler is not enabled.
    {files:["src/components/list.tsx"],rules:{"react/incompatible-library":"off"}},
  ],
  rules: {
    // Hoisted components keep the public entry point above its private helpers.
    "func-style":["error","declaration",{allowArrowFunctions:true}],
    "no-use-before-define":["error",{functions:false}],
    // Keep a browser confirmation before destructive changes or external retries.
    "no-alert":"off",
    // Compiler-internal unsupported syntax diagnostics are not runtime errors.
    "react/todo":"off",
    "shadcn/no-restyle": ["error", { allow: ["layout"] }],
    "shadcn/no-raw-colors": "error",
    "shadcn/no-arbitrary-values": ["error", { allow: ["layout"] }],
    "shadcn/no-inline-styles": "error",
    "shadcn/require-static-classes": "error",
  },
});
