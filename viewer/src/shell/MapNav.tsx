import type { OrbitKeyboardCommand } from "../orbitKeyboard";

const PAN_M = 160;
const ZOOM_RATIO = 0.7;

export function MapNav({ onNudge }: { onNudge: (command: OrbitKeyboardCommand) => void }) {
  return (
    <div className="map-nav" aria-label="Map movement">
      <button type="button" className="map-nav__north" aria-label="Pan north" onClick={() => onNudge({ type: "pan", deltaEastM: 0, deltaSouthM: -PAN_M })}>
        N
      </button>
      <button type="button" className="map-nav__west" aria-label="Pan west" onClick={() => onNudge({ type: "pan", deltaEastM: -PAN_M, deltaSouthM: 0 })}>
        W
      </button>
      <button type="button" className="map-nav__in" aria-label="Zoom in" onClick={() => onNudge({ type: "zoom", direction: "in", ratio: ZOOM_RATIO })}>
        +
      </button>
      <button type="button" className="map-nav__east" aria-label="Pan east" onClick={() => onNudge({ type: "pan", deltaEastM: PAN_M, deltaSouthM: 0 })}>
        E
      </button>
      <button type="button" className="map-nav__south" aria-label="Pan south" onClick={() => onNudge({ type: "pan", deltaEastM: 0, deltaSouthM: PAN_M })}>
        S
      </button>
      <button type="button" className="map-nav__left" aria-label="Rotate left" onClick={() => onNudge({ type: "rotate", direction: "left" })}>
        ↺
      </button>
      <button type="button" className="map-nav__out" aria-label="Zoom out" onClick={() => onNudge({ type: "zoom", direction: "out", ratio: ZOOM_RATIO })}>
        −
      </button>
      <button type="button" className="map-nav__right" aria-label="Rotate right" onClick={() => onNudge({ type: "rotate", direction: "right" })}>
        ↻
      </button>
    </div>
  );
}
