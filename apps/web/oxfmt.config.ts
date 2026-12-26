import preset from "ultracite/oxfmt";

export default {
  ...preset,
  ignorePatterns: [
    ...(preset.ignorePatterns ?? []),
    "src/routeTree.gen.ts",
    "src/components/ui/**",
    ".output/**",
    ".tanstack/**",
    "test-results/**",
  ],
};
