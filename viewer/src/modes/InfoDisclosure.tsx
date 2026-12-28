import type { ReactNode } from "react";
import "./panels.css";

/**
 * A short badge with the full note behind it. Native details keeps the whole
 * text in the DOM, so closing it never drops a warning.
 */
export function InfoDisclosure({
  badge,
  label,
  tone = "info",
  defaultOpen = false,
  children,
}: {
  badge: string;
  label: string;
  tone?: "info" | "warn";
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="gs-info" data-tone={tone} open={defaultOpen}>
      <summary>
        <span className="gs-info__badge">{badge}</span>
        <span className="gs-info__label">{label}</span>
      </summary>
      <div className="gs-info__body">{children}</div>
    </details>
  );
}
