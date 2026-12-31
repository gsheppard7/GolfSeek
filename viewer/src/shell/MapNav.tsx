import type { OrbitKeyboardCommand } from "../orbitKeyboard";

const PAN_M = 160;
const ZOOM_RATIO = 0.7;

const ICON_PATHS = {
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  left: "M19 12H5M11 6l-6 6 6 6",
  right: "M5 12h14M13 6l6 6-6 6",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  rotateLeft: "M4 5v5h5M4.6 10a8 8 0 1 1-.4 5",
  rotateRight: "M20 5v5h-5M19.4 10a8 8 0 1 0 .4 5",
  fit: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  cube: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  plan: "M4 4h16v16H4zM4 12h16M12 4v16",
  layers: "M12 4l9 5-9 5-9-5zM3 14l9 5 9-5",
  dots: "M7 8h.01M14 6h.01M17 12h.01M10 13h.01M6 17h.01M15 18h.01",
  zones: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  play: "M8 5l11 7-11 7z",
  stop: "M7 7h10v10H7z",
  chevron: "M6 9l6 6 6-6",
  flag: "M7 21V4l10 4-10 4",
  golfer: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  code: "M9 8l-4 4 4 4M15 8l4 4-4 4",
} as const;

export type IconName = keyof typeof ICON_PATHS;

/** Decorative line icon. The control that holds it must carry the accessible name. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

/** Icon-only map control. The label is both the tooltip and the accessible name. */
export function MapButton({
  icon,
  label,
  pressed,
  onClick,
}: {
  icon: IconName;
  label: string;
  pressed?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" title={label} aria-pressed={pressed} onClick={onClick}>
      <Icon name={icon} />
      <span className="sr-only">{label}</span>
    </button>
  );
}

const CONTROLS: { slot: string; label: string; icon: IconName; command: OrbitKeyboardCommand }[] = [
  { slot: "north", label: "Pan north", icon: "up", command: { type: "pan", deltaEastM: 0, deltaSouthM: -PAN_M } },
  { slot: "west", label: "Pan west", icon: "left", command: { type: "pan", deltaEastM: -PAN_M, deltaSouthM: 0 } },
  { slot: "in", label: "Zoom in", icon: "plus", command: { type: "zoom", direction: "in", ratio: ZOOM_RATIO } },
  { slot: "east", label: "Pan east", icon: "right", command: { type: "pan", deltaEastM: PAN_M, deltaSouthM: 0 } },
  { slot: "south", label: "Pan south", icon: "down", command: { type: "pan", deltaEastM: 0, deltaSouthM: PAN_M } },
  { slot: "left", label: "Rotate left", icon: "rotateLeft", command: { type: "rotate", direction: "left" } },
  { slot: "out", label: "Zoom out", icon: "minus", command: { type: "zoom", direction: "out", ratio: ZOOM_RATIO } },
  { slot: "right", label: "Rotate right", icon: "rotateRight", command: { type: "rotate", direction: "right" } },
];

export function MapNav({ onNudge }: { onNudge: (command: OrbitKeyboardCommand) => void }) {
  return (
    <div className="map-nav" role="group" aria-label="Map movement">
      {CONTROLS.map((control) => (
        <button
          key={control.slot}
          type="button"
          className={`map-nav__${control.slot}`}
          aria-label={control.label}
          title={control.label}
          onClick={() => onNudge(control.command)}
        >
          <Icon name={control.icon} />
        </button>
      ))}
    </div>
  );
}
