import { createContext } from "react";

export const Appearance = createContext<{ dark: boolean; toggle: () => void }>({
  dark: false,
  toggle: () => {
    /* overridden by the theme decorator */
  },
});
