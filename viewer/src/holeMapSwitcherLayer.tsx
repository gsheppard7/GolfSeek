import type { HoleOverlaySelection, ParsedFeaturePolygon } from "./features";
import {
  formatMapHoleSwitcherLabel,
  holeHasPlayingPolygons,
  MAP_HOLE_SWITCHER_HOLES,
} from "./holeMapSwitcher";

export function MapHoleSwitcher({
  polygons,
  selectedHole,
  onSelectHole,
}: {
  polygons: ParsedFeaturePolygon[];
  selectedHole: HoleOverlaySelection;
  onSelectHole: (hole: number) => void;
}) {
  return (
    <div className="map-hole-switcher" id="map-hole-switcher" role="group" aria-label="Hole">
      {MAP_HOLE_SWITCHER_HOLES.map((hole) => {
        const available = holeHasPlayingPolygons(polygons, hole);
        const pressed = selectedHole === hole;
        return (
          <button
            key={hole}
            type="button"
            className={available ? "map-hole-switcher__hole" : "map-hole-switcher__hole map-hole-switcher__hole--unavailable"}
            aria-pressed={pressed}
            aria-label={formatMapHoleSwitcherLabel(hole, available)}
            title={formatMapHoleSwitcherLabel(hole, available)}
            onClick={() => onSelectHole(hole)}
          >
            {hole}
            {!available && <span className="map-hole-switcher__unavailable-mark" aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}