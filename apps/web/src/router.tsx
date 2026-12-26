import { createRouter } from "@tanstack/react-router";

import { routeTree } from "./routeTree.gen";

export const getRouter = () =>
  createRouter({
    routeTree,
    parseSearch: (value) => Object.fromEntries(new URLSearchParams(value)),
    stringifySearch: (values) => {
      const entries = Object.entries(values).filter(
        ([, value]) => value !== undefined
      );
      return entries.length
        ? `?${new URLSearchParams(entries).toString()}`
        : "";
    },
  });
declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
