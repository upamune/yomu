import { useContext } from "react";
import type { CSSProperties } from "react";

import tokens from "../../../packages/design/tokens.json";
import { Appearance } from "./appearance";

export function Palette({ roles }: { roles: (keyof typeof tokens.colors)[] }) {
  const { dark } = useContext(Appearance);
  return (
    <div className="catalog-palette">
      {roles.map((role) => {
        const hex = tokens.colors[role][dark ? 1 : 0];
        return (
          <div key={role}>
            <div
              className="catalog-swatch"
              style={{ "--swatch": hex } as CSSProperties}
            />
            <b>{role}</b>
            <code>{hex}</code>
          </div>
        );
      })}
    </div>
  );
}

export function Specimens({ group }: { group: "type" | "space" | "radius" }) {
  return (
    <div className="catalog-metrics">
      {Object.entries(tokens[group]).map(([role, value]) => (
        <div
          key={role}
          className="catalog-metric"
          style={{ "--unit": value } as CSSProperties}
        >
          <code>{role}</code>
          <span data-kind={group}>
            {group === "type" ? "朝の便を読む" : ""}
          </span>
          <b>{value}</b>
        </div>
      ))}
    </div>
  );
}
