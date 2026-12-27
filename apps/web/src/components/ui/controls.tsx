import type { ComponentProps } from "react";

import { withKey } from "../../lib/shortcuts";
import type { Shortcut } from "../../lib/shortcuts";
import { Button } from "./button";
import { KeyHint } from "./shortcut";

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
  shortcut,
  visibility = "",
  starred = false,
  ...props
}: Omit<ComponentProps<"button">, "className"> & {
  label: string;
  shortcut?: Shortcut;
  visibility?: "" | "single" | "wide" | "compact";
  starred?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={withKey(label, shortcut)}
      title={withKey(label, shortcut)}
      className={`ib ${visibility}${starred ? " gold" : ""}`.trim()}
      {...props}
    >
      {children}
      {shortcut && <KeyHint name={shortcut} />}
    </button>
  );
}
