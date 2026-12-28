import { useEffect, useRef } from "react";
import { Icon } from "./MapNav";
import type { ScorecardHole } from "./TopBar";

export function HoleRail({
  holes,
  teeSetId,
  selected,
  mapped,
  onSelect,
}: {
  holes: ScorecardHole[];
  teeSetId: string;
  selected: number | "all";
  mapped: Set<number>;
  onSelect: (hole: number) => void;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  const index = typeof selected === "number" ? holes.findIndex((hole) => hole.hole === selected) : 0;
  const previous = holes[Math.max(0, index - 1)];
  const next = holes[Math.min(holes.length - 1, index + 1)];

  // Keep the chosen pill in sight. Only the strip scrolls, never the page.
  useEffect(() => {
    const list = listRef.current;
    const pill = list?.querySelector<HTMLElement>(".is-selected");
    if (!list || !pill) return;
    list.scrollLeft = pill.offsetLeft - (list.clientWidth - pill.offsetWidth) / 2;
  }, [selected, holes.length]);

  return (
    <nav className="hole-rail" aria-label="Holes">
      <button
        type="button"
        className="hole-rail__step"
        aria-label="Previous hole"
        title="Previous hole"
        onClick={() => previous && onSelect(previous.hole)}
        disabled={!previous || previous.hole === selected}
      >
        <Icon name="left" />
      </button>
      <ol ref={listRef}>
        {holes.map((hole) => {
          const available = mapped.has(hole.hole);
          const yards = hole.yards[teeSetId];
          const details = [
            hole.par ? `Par ${hole.par}` : "",
            yards ? `${yards} yd` : "",
            available ? "" : "not mapped",
          ].filter(Boolean);
          const classes = ["hole-rail__button"];
          if (selected === hole.hole) classes.push("is-selected");
          if (!available) classes.push("is-unmapped");
          return (
            <li key={hole.hole}>
              <button
                type="button"
                className={classes.join(" ")}
                aria-pressed={selected === hole.hole}
                title={[`Hole ${hole.hole}`, ...details].join(" · ")}
                onClick={() => onSelect(hole.hole)}
              >
                <span className="sr-only">Hole </span>
                <span className="hole-rail__number">{hole.hole}</span>
                {details.length > 0 && <span className="hole-rail__meta"> {details.join(" · ")}</span>}
              </button>
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        className="hole-rail__step"
        aria-label="Next hole"
        title="Next hole"
        onClick={() => next && onSelect(next.hole)}
        disabled={!next || next.hole === selected}
      >
        <Icon name="right" />
      </button>
    </nav>
  );
}
