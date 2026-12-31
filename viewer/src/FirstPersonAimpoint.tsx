import { Line } from "@react-three/drei";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { pickSurfacePolygon, type ParsedFeaturePolygon } from "./features";
import type { Manifest } from "./geo";
import type { CameraView } from "./roundCamera";
import { localGroundYOffset } from "./shot";

export type EyeView = Extract<CameraView, { mode: "eye" }>;

const CARDINALS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];

export const POV_HEIGHTS: { label: string; meters: number }[] = [
  { label: "5 ft", meters: 1.7 },
  { label: "12 ft", meters: 3.66 },
  { label: "30 ft", meters: 9.15 },
];

/** Default elevated vantage (~12 ft) so fairway shape, bunkers, and ridges read cleanly. */
export const DEFAULT_POV_HEIGHT_M = 3.66;

const AIM_ZONE_COLORS = {
  optimal: new THREE.Color("#4ef28b"), // fairway / green / tee
  ok: new THREE.Color("#ffc84a"), // rough / deep_rough / unknown
  bad: new THREE.Color("#ff5a52"), // bunker / water / wetland
} as const;

export type AimZoneKind = keyof typeof AIM_ZONE_COLORS;

/** Shared classification so POV Aim Wall and overhead Aim Range match 1:1. */
export function classifyAimSurface(surface: string | null | undefined): AimZoneKind {
  if (surface === "fairway" || surface === "green" || surface === "tee") return "optimal";
  if (surface === "bunker" || surface === "water" || surface === "wetland" || surface === "wetlands") return "bad";
  return "ok";
}

export interface AimRangeSegment {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y0: number;
  y1: number;
  zone: AimZoneKind;
  color: string;
}

/**
 * Sample the actual mapped course polygons across a lateral band perpendicular
 * to the aim line at the target distance. Used by both POV and overhead map.
 */
export function buildAimRangeSegments({
  startX,
  startZ,
  targetX,
  targetZ,
  manifest,
  elevation,
  mask,
  features,
  segments = 44,
}: {
  startX: number;
  startZ: number;
  targetX: number;
  targetZ: number;
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  features: ParsedFeaturePolygon[];
  segments?: number;
}): { items: AimRangeSegment[]; ux: number; uz: number; rx: number; rz: number; totalDistM: number; halfSpanM: number } {
  const totalDistM = Math.max(10, Math.hypot(targetX - startX, targetZ - startZ));
  const ux = (targetX - startX) / totalDistM;
  const uz = (targetZ - startZ) / totalDistM;
  const rx = -uz;
  const rz = ux;
  const halfSpanM = Math.min(54, Math.max(30, totalDistM * 0.22));
  const items: AimRangeSegment[] = [];

  for (let i = 0; i < segments; i++) {
    const lat0 = -halfSpanM + (i / segments) * halfSpanM * 2;
    const lat1 = -halfSpanM + ((i + 1) / segments) * halfSpanM * 2;
    const midLat = (lat0 + lat1) / 2;
    const x0 = targetX + rx * lat0;
    const z0 = targetZ + rz * lat0;
    const x1 = targetX + rx * lat1;
    const z1 = targetZ + rz * lat1;
    const pick = pickSurfacePolygon(features, targetX + rx * midLat, targetZ + rz * midLat);
    const zone = classifyAimSurface(pick?.canonicalClass);
    items.push({
      x0,
      z0,
      x1,
      z1,
      y0: localGroundYOffset(manifest, elevation, mask, x0, z0),
      y1: localGroundYOffset(manifest, elevation, mask, x1, z1),
      zone,
      color: `#${AIM_ZONE_COLORS[zone].getHexString()}`,
    });
  }
  return { items, ux, uz, rx, rz, totalDistM, halfSpanM };
}

/**
 * Overhead translucent Aim Range strip across the target distance, matching the
 * POV Aim Wall (Green = Optimal, Amber = OK, Red = Avoid).
 */
export function OverheadAimRangeBar({
  startX,
  startZ,
  targetX,
  targetZ,
  manifest,
  elevation,
  mask,
  features,
}: {
  startX: number;
  startZ: number;
  targetX: number;
  targetZ: number;
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  features: ParsedFeaturePolygon[];
}) {
  const data = useMemo(() => {
    const { items, ux, uz } = buildAimRangeSegments({
      startX,
      startZ,
      targetX,
      targetZ,
      manifest,
      elevation,
      mask,
      features,
      segments: 44,
    });
    const halfDepth = 2.8;
    const positions = new Float32Array(items.length * 4 * 3);
    const colors = new Float32Array(items.length * 4 * 3);
    const indices: number[] = [];

    items.forEach((seg, i) => {
      const c = AIM_ZONE_COLORS[seg.zone];
      const base = i * 4;
      const y0 = seg.y0 + 0.55;
      const y1 = seg.y1 + 0.55;
      const corners: [number, number, number][] = [
        [seg.x0 - ux * halfDepth, y0, seg.z0 - uz * halfDepth],
        [seg.x1 - ux * halfDepth, y1, seg.z1 - uz * halfDepth],
        [seg.x0 + ux * halfDepth, y0, seg.z0 + uz * halfDepth],
        [seg.x1 + ux * halfDepth, y1, seg.z1 + uz * halfDepth],
      ];
      corners.forEach(([cx, cy, cz], k) => {
        const vi = (base + k) * 3;
        positions[vi] = cx;
        positions[vi + 1] = cy;
        positions[vi + 2] = cz;
        colors[vi] = c.r;
        colors[vi + 1] = c.g;
        colors[vi + 2] = c.b;
      });
      indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    });

    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geom.setIndex(indices);
    const targetY = localGroundYOffset(manifest, elevation, mask, targetX, targetZ) + 0.72;
    return { geom, targetY };
  }, [startX, startZ, targetX, targetZ, manifest, elevation, mask, features]);

  useEffect(() => () => data.geom.dispose(), [data.geom]);

  return (
    <group>
      <mesh geometry={data.geom} renderOrder={17}>
        <meshBasicMaterial
          vertexColors
          transparent
          opacity={0.58}
          depthTest={false}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh position={[targetX, data.targetY, targetZ]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={22}>
        <ringGeometry args={[1.8, 3.0, 28]} />
        <meshBasicMaterial color="#ffe072" transparent opacity={0.95} depthTest={false} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

/** Convert math azimuth (degrees from east, +south) into compass bearing (0=N, 90=E, 180=S, 270=W). */
export function compassFromAzimuth(aimDegFromEast: number): { deg: number; cardinal: string } {
  const deg = ((aimDegFromEast + 90) % 360 + 360) % 360;
  const idx = Math.round(deg / 22.5) % 16;
  return { deg: Math.round(deg), cardinal: CARDINALS[idx] };
}

function createLightCurtainMaterial(maxAlpha: number) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    uniforms: {
      uMaxAlpha: { value: maxAlpha },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aHeightT;
      varying vec3 vColor;
      varying float vHeightT;
      void main() {
        vColor = aColor;
        vHeightT = aHeightT;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uMaxAlpha;
      varying vec3 vColor;
      varying float vHeightT;
      void main() {
        // Brighter ribbon right along the ground edge, smoothly vanishing upward into sky.
        float fade = pow(1.0 - clamp(vHeightT, 0.0, 1.0), 1.65);
        float bottomEdge = smoothstep(0.0, 0.04, vHeightT) * 0.65 + 0.35;
        float alpha = uMaxAlpha * fade * bottomEdge;
        gl_FragColor = vec4(vColor, alpha);
      }
    `,
  });
}

function createBeamMaterial(hex: string, maxAlpha: number) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(hex) },
      uMaxAlpha: { value: maxAlpha },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uMaxAlpha;
      varying vec2 vUv;
      void main() {
        float vertical = pow(1.0 - clamp(vUv.y, 0.0, 1.0), 1.25);
        float alpha = uMaxAlpha * vertical;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
}

/**
 * Clean First-Person POV guidance with zero stacked text pills:
 * - Translucent vertical **Aim Wall** downrange colored by actual mapped surfaces
 *   (Green = Optimal fairway/green, Amber = OK rough, Red = Avoid bunker/water).
 * - Tall soft **Beam of Light** centered on the Aimpoint.
 * - Quiet terrain-hugging sightline with subtle pill-free 100-yd ground ticks.
 * - Clean red/white flagstick on the pin when aiming offset from the flag.
 */
export function FirstPersonAimpointScene({
  eye,
  manifest,
  elevation,
  mask,
  features,
  exaggeration,
}: {
  eye: EyeView;
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  features: ParsedFeaturePolygon[];
  exaggeration: number;
}) {
  const invEx = 1 / Math.max(exaggeration, 0.01);

  const hasTarget = eye.targetX != null && eye.targetZ != null;
  const targetX = hasTarget ? eye.targetX! : eye.x + Math.cos((eye.aimDegFromEast * Math.PI) / 180) * 140;
  const targetZ = hasTarget ? eye.targetZ! : eye.z + Math.sin((eye.aimDegFromEast * Math.PI) / 180) * 140;
  const totalDistM = Math.max(10, Math.hypot(targetX - eye.x, targetZ - eye.z));
  const ux = (targetX - eye.x) / totalDistM;
  const uz = (targetZ - eye.z) / totalDistM;
  const rx = -uz;
  const rz = ux;

  const targetGroundY = useMemo(
    () => eye.targetY ?? localGroundYOffset(manifest, elevation, mask, targetX, targetZ),
    [eye.targetY, manifest, elevation, mask, targetX, targetZ],
  );

  // Subtle terrain-draped center sightline.
  const sightline = useMemo(() => {
    const steps = Math.max(12, Math.min(80, Math.round(totalDistM / 4)));
    const pts: [number, number, number][] = [];
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const x = eye.x + (targetX - eye.x) * f;
      const z = eye.z + (targetZ - eye.z) * f;
      const gy = localGroundYOffset(manifest, elevation, mask, x, z);
      pts.push([x, gy + 0.35 * invEx, z]);
    }
    return pts;
  }, [eye.x, eye.z, targetX, targetZ, totalDistM, manifest, elevation, mask, invEx]);

  // Quiet pill-free 100-yard ground bars for subtle perspective.
  const yardTicks = useMemo(() => {
    const ticks: [number, number, number][][] = [];
    if (totalDistM < 105) return ticks;
    for (let yd = 100; yd < totalDistM / 0.9144 - 22; yd += 100) {
      const d = yd * 0.9144;
      const x = eye.x + ux * d;
      const z = eye.z + uz * d;
      const y = localGroundYOffset(manifest, elevation, mask, x, z) + 0.4 * invEx;
      const half = 4.2;
      ticks.push([
        [x - rx * half, y, z - rz * half],
        [x + rx * half, y, z + rz * half],
      ]);
    }
    return ticks;
  }, [eye.x, eye.z, ux, uz, rx, rz, totalDistM, manifest, elevation, mask, invEx]);

  // Translucent sky-fading Aim Wall perpendicular to the aim line at target distance,
  // colored strictly by actual mapped course polygons underneath each strip.
  const wallHeight = 36 * invEx;
  const curtainGeometry = useMemo(() => {
    const halfSpanM = Math.min(54, Math.max(30, totalDistM * 0.22));
    const segments = 44;
    const positions = new Float32Array((segments + 1) * 2 * 3);
    const colors = new Float32Array((segments + 1) * 2 * 3);
    const heightTs = new Float32Array((segments + 1) * 2);
    const indices: number[] = [];
    const baseLine: [number, number, number][] = [];

    for (let i = 0; i <= segments; i++) {
      const frac = i / segments;
      const lat = -halfSpanM + frac * halfSpanM * 2;
      const x = targetX + rx * lat;
      const z = targetZ + rz * lat;
      const gy = localGroundYOffset(manifest, elevation, mask, x, z) + 0.25 * invEx;
      const pick = pickSurfacePolygon(features, x, z);
      const zone = classifyAimSurface(pick?.canonicalClass);
      const c = AIM_ZONE_COLORS[zone];

      const vBottom = i * 2;
      const vTop = vBottom + 1;

      positions[vBottom * 3] = x;
      positions[vBottom * 3 + 1] = gy;
      positions[vBottom * 3 + 2] = z;
      positions[vTop * 3] = x;
      positions[vTop * 3 + 1] = gy + wallHeight;
      positions[vTop * 3 + 2] = z;

      colors[vBottom * 3] = c.r;
      colors[vBottom * 3 + 1] = c.g;
      colors[vBottom * 3 + 2] = c.b;
      colors[vTop * 3] = c.r;
      colors[vTop * 3 + 1] = c.g;
      colors[vTop * 3 + 2] = c.b;

      heightTs[vBottom] = 0;
      heightTs[vTop] = 1;
      baseLine.push([x, gy + 0.1 * invEx, z]);

      if (i < segments) {
        indices.push(vBottom, vBottom + 2, vTop);
        indices.push(vTop, vBottom + 2, vTop + 2);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geom.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
    geom.setAttribute("aHeightT", new THREE.BufferAttribute(heightTs, 1));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return { geom, baseLine };
  }, [targetX, targetZ, rx, rz, totalDistM, manifest, elevation, mask, features, invEx, wallHeight]);

  const curtainMat = useMemo(() => createLightCurtainMaterial(0.36), []);
  const coreBeamMat = useMemo(() => createBeamMaterial("#fff5c2", 0.72), []);
  const haloBeamMat = useMemo(() => createBeamMaterial("#ffe072", 0.34), []);

  useEffect(() => {
    return () => {
      curtainGeometry.geom.dispose();
    };
  }, [curtainGeometry]);

  useEffect(() => {
    return () => {
      curtainMat.dispose();
      coreBeamMat.dispose();
      haloBeamMat.dispose();
    };
  }, [curtainMat, coreBeamMat, haloBeamMat]);

  const showPin =
    eye.pinX != null &&
    eye.pinZ != null &&
    Math.hypot(eye.pinX - targetX, eye.pinZ - targetZ) > 3.5;

  const pinGroundY = useMemo(() => {
    if (!showPin) return 0;
    return eye.pinY ?? localGroundYOffset(manifest, elevation, mask, eye.pinX!, eye.pinZ!);
  }, [showPin, eye.pinX, eye.pinZ, eye.pinY, manifest, elevation, mask]);

  const beamHeight = 68 * invEx;
  const pinPoleHeight = 10 * invEx;

  return (
    <group>
      {/* Translucent surface-colored Aim Wall (Green = Optimal, Amber = OK, Red = Avoid) */}
      <mesh geometry={curtainGeometry.geom} material={curtainMat} renderOrder={18} />
      <Line
        points={curtainGeometry.baseLine}
        color="#ffffff"
        lineWidth={1.6}
        transparent
        opacity={0.45}
        depthTest={true}
        renderOrder={19}
      />

      {/* Quiet terrain-hugging center sightline */}
      <Line
        points={sightline}
        color="#ffe072"
        lineWidth={2.5}
        transparent
        opacity={0.78}
        depthTest={true}
        renderOrder={19}
      />

      {/* Subtle pill-free 100-yard ground cross-bars */}
      {yardTicks.map((pts, idx) => (
        <Line
          key={idx}
          points={pts}
          color="#fff6cf"
          lineWidth={1.8}
          transparent
          opacity={0.5}
          depthTest={true}
          renderOrder={19}
        />
      ))}

      {/* Tall translucent Beam of Light rising straight from the Aimpoint */}
      <group position={[targetX, targetGroundY, targetZ]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.35 * invEx, 0]} renderOrder={20}>
          <ringGeometry args={[2.8, 4.4, 40]} />
          <meshBasicMaterial color="#ffe072" transparent opacity={0.9} depthTest={true} side={THREE.DoubleSide} />
        </mesh>
        <mesh position={[0, beamHeight / 2, 0]} material={haloBeamMat} renderOrder={21}>
          <cylinderGeometry args={[1.45, 2.2, beamHeight, 16, 1, true]} />
        </mesh>
        <mesh position={[0, beamHeight / 2, 0]} material={coreBeamMat} renderOrder={22}>
          <cylinderGeometry args={[0.38, 0.72, beamHeight, 12, 1, true]} />
        </mesh>
      </group>

      {/* Subtle reference pin flagstick when aiming off the flag */}
      {showPin && (
        <group position={[eye.pinX!, pinGroundY, eye.pinZ!]}>
          <Line
            points={[
              [0, 0.25 * invEx, 0],
              [0, pinPoleHeight, 0],
            ]}
            color="#ffffff"
            lineWidth={2.4}
            transparent
            opacity={0.92}
            depthTest={true}
            renderOrder={20}
          />
          <mesh position={[1.6, pinPoleHeight - 1.1 * invEx, 0]} scale={[1, invEx, 1]} renderOrder={21}>
            <boxGeometry args={[3.2, 2.0, 0.2]} />
            <meshBasicMaterial color="#ff5e57" depthTest={true} />
          </mesh>
        </group>
      )}
    </group>
  );
}

/** Minimal phone-friendly floating HUD overlay for First-Person POV. */
export function FirstPersonHud({
  eye,
  pickBall,
  onTogglePickBall,
  onHeight,
  onSnap,
  onExit,
}: {
  eye: EyeView;
  pickBall: boolean;
  onTogglePickBall: () => void;
  onHeight: (meters: number) => void;
  onSnap: () => void;
  onExit: () => void;
}) {
  const { deg, cardinal } = compassFromAzimuth(eye.aimDegFromEast);
  const currentHeight = eye.eyeHeightM ?? DEFAULT_POV_HEIGHT_M;
  return (
    <div className="fp-hud" aria-label="First-person POV with aimpoint">
      <div className="fp-hud__top">
        <span className="fp-hud__badge">
          {cardinal} {deg}°
        </span>
        <strong className="fp-hud__aim">
          {pickBall
            ? "Tap terrain to move ball"
            : `${eye.clubLabel ? `${eye.clubLabel} · ` : ""}${eye.aimText || "Aimpoint"}${eye.distanceYd ? ` · ${eye.distanceYd} yd` : ""}`}
        </strong>
        {!pickBall && (
          <span className="fp-wall-key" aria-label="Aim wall colors">
            <i data-zone="optimal">Optimal</i>
            <i data-zone="ok">OK</i>
            <i data-zone="bad">Avoid</i>
          </span>
        )}
      </div>

      {/* Center subtle alignment crosshair */}
      <div className="fp-reticle" aria-hidden="true">
        <i />
      </div>

      <div className="fp-hud__bottom">
        <div className="fp-heights" role="group" aria-label="Camera height">
          {POV_HEIGHTS.map((h) => (
            <button
              key={h.label}
              type="button"
              className="fp-btn fp-btn--sm"
              aria-pressed={Math.abs(currentHeight - h.meters) < 0.25}
              onClick={() => onHeight(h.meters)}
            >
              {h.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="fp-btn"
          aria-pressed={pickBall}
          onClick={onTogglePickBall}
        >
          {pickBall ? "Cancel move" : "Move ball"}
        </button>
        <button type="button" className="fp-btn fp-btn--accent" onClick={onSnap}>
          ⊕ Snap to aim
        </button>
        <button type="button" className="fp-btn" onClick={onExit}>
          Overhead map
        </button>
      </div>
    </div>
  );
}
