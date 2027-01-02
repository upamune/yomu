import type { ComponentProps } from "react";
import { ChevronDown } from "lucide-react";

export function Select({ children, className, ...props }: ComponentProps<"select">) {
  return (
    <span className="select-field">
      <select className={className} {...props}>
        {children}
      </select>
      <ChevronDown aria-hidden="true" size={16} />
    </span>
  );
}
