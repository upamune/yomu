import type { Shortcut } from "../../lib/shortcuts";
import { shortcuts } from "../../lib/shortcuts";

export function KeyHint({ name }: { name: Shortcut }) {
  return (
    <span className="key-hint" aria-hidden="true">
      {shortcuts[name].split(" ").map((key) => (
        <kbd key={key}>{key}</kbd>
      ))}
    </span>
  );
}
