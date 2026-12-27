import type { ComponentProps } from "react";

import { Button } from "./button";

export function Action({
  primary = false,
  children,
  ...props
}: ComponentProps<typeof Button> & { primary?: boolean }) {
  return (
    <Button
      variant={primary ? "default" : "secondary"}
      size="lg"
      type="button"
      {...props}
    >
      {children}
    </Button>
  );
}
export function IconButton({
  label,
  children,
  visibility = "",
  starred = false,
  ...props
}: Omit<ComponentProps<"button">, "className"> & {
  label: string;
  visibility?: "" | "single" | "wide" | "compact";
  starred?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`ib ${visibility}${starred ? " gold" : ""}`.trim()}
      {...props}
    >
      {children}
    </button>
  );
}
