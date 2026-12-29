import type { SavedStrategiesResponse } from "../plannerApi";
import { pickerItems } from "./briefing";
import "./entry.css";
import type { EntryHole, EntryTeeSet } from "./landing";

export interface HolePickerProps {
  holes: EntryHole[];
  teeSet: EntryTeeSet | null;
  selected: number | null;
  mappedHoles: ReadonlySet<number> | null;
  savedStrategies: SavedStrategiesResponse | null;
  playerId: string;
  onSelectHole: (hole: number) => void;
  onClose?: () => void;
}

/** Unmapped holes stay selectable. Their briefing still shows the scorecard. */
export function HolePicker({
  holes,
  teeSet,
  selected,
  mappedHoles,
  savedStrategies,
  playerId,
  onSelectHole,
  onClose,
}: HolePickerProps) {
  const items = pickerItems(holes, teeSet?.id ?? "", mappedHoles, savedStrategies, playerId);
  return (
    <section className="gs-entry gs-entry-panel gs-entry-picker" aria-label="Choose a hole">
      <header className="gs-entry-panel-head">
        <div>
          <p className="gs-entry-kicker">Play a Hole</p>
          <h2>Which hole is next?</h2>
        </div>
        {onClose && (
          <button type="button" className="gs-entry-icon-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        )}
      </header>
      <p className="gs-entry-note">
        {teeSet ? `${teeSet.name} tees, scorecard yards.` : "Choose a tee to see yardages."} ★ marks a saved strategy.
      </p>
      <ol className="gs-entry-holes">
        {items.map((item) => (
          <li key={item.hole}>
            <button
              type="button"
              className={item.mapped === false ? "gs-entry-hole is-unmapped" : "gs-entry-hole"}
              data-hole={item.hole}
              aria-pressed={selected === item.hole}
              aria-label={[
                `Hole ${item.hole}`,
                item.name,
                item.par == null ? "par unavailable" : `par ${item.par}`,
                item.yards == null ? "yardage unavailable" : `${item.yards} yards`,
                item.mapped === false && "not mapped",
                item.saved && "saved strategy",
              ]
                .filter(Boolean)
                .join(", ")}
              onClick={() => onSelectHole(item.hole)}
            >
              <b>
                {item.hole}
                {item.saved && <i>★</i>}
              </b>
              <span>Par {item.par ?? "—"}</span>
              <span>{item.yards == null ? "—" : `${item.yards} yd`}</span>
              {item.mapped === false && <small>Not mapped</small>}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
