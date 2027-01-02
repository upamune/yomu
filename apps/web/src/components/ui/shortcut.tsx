import type { Shortcut } from "../../lib/shortcuts";
import { keyLabel } from "../../lib/shortcuts";

export function KeyHint({ name }: { name: Shortcut }) {
  return (
    <span className="key-hint" aria-hidden="true">
      {keyLabel(name).split(" ").map((key) => (
        <kbd key={key}>{key}</kbd>
      ))}
    </span>
  );
}
