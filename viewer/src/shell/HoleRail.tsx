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
  const index = typeof selected === "number" ? holes.findIndex((hole) => hole.hole === selected) : 0;
  const previous = holes[Math.max(0, index - 1)];
  const next = holes[Math.min(holes.length - 1, index + 1)];
  return (
    <nav className="hole-rail" aria-label="Holes">
      <div className="hole-rail__pager">
        <button type="button" onClick={() => previous && onSelect(previous.hole)} disabled={!previous || previous.hole === selected}>
          Prev
        </button>
        <button type="button" onClick={() => next && onSelect(next.hole)} disabled={!next || next.hole === selected}>
          Next
        </button>
      </div>
      <ol>
        {holes.map((hole) => {
          const available = mapped.has(hole.hole);
          const yards = hole.yards[teeSetId];
          return (
            <li key={hole.hole}>
              <button
                type="button"
                className={selected === hole.hole ? "hole-rail__button is-selected" : "hole-rail__button"}
                aria-pressed={selected === hole.hole}
                onClick={() => onSelect(hole.hole)}
              >
                <span className="hole-rail__number">{hole.hole}</span>
                <span className="hole-rail__meta">
                  Par {hole.par}
                  {yards ? ` · ${yards}` : ""}
                  {available ? "" : " · incomplete"}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
