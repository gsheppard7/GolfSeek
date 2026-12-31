import { CourseScene } from "./CourseScene";
import { DEFAULT_POV_HEIGHT_M, FirstPersonAimpointScene, OverheadAimRangeBar } from "./FirstPersonAimpoint";
import type { CourseStudio } from "./useCourseStudio";
import { DecisionMap, type DecisionLayers } from "./DecisionMap";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { Canvas, type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { Line, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import {
  buildFeatureGeometry,
  filterSurfacePolygonsForHoleView,
  pickSurfacePolygon,
  SURFACE_COLORS,
  type HoleOverlaySelection,
  type ParsedFeaturePolygon,
  type SurfacePick,
} from "./features";
import { sampleGrid, type Manifest, type Sample } from "./geo";
import { ShotOverlay } from "./shotOverlay";
import {
  courseOrbitFrame,
  holeOrbitFrame,
  replayCameraPose,
  type CameraView,
  type LocalBoundsXZ,
} from "./roundCamera";
import { analysisGridBoundsXZ, clampOrbitPanTarget, orbitZoomLimits } from "./orbitClamp";
import { applyOrbitPanNudge, applyOrbitZoomDolly, type OrbitKeyboardCommand } from "./orbitKeyboard";
import { northUpOrbitPose, orbitHeadingDegFromNorth } from "./orbitHeading";
import { RoundMapMarkers } from "./roundMapMarkersLayer";
import { StoredTeeShotMarkers } from "./storedTeeShotMarkersLayer";
import type { StoredTeeShotRecord } from "./teeShot";
import { buildShotPathPoints, localGroundYOffset, type HoleShotCloud, type HoleShotResult } from "./shot";

export type { CameraView } from "./roundCamera";

function axisSamples(count: number, stride: number): number[] {
  const samples: number[] = [];
  for (let index = 0; index < count; index += stride) samples.push(index);
  if (samples[samples.length - 1] !== count - 1) samples.push(count - 1);
  return samples;
}

// High-definition mesh builder: renders at up to 2m spacing (1m on smaller grids)
// and pairs with a full-resolution 1m normal map built from the analysis DEM.
function buildGeometry(manifest: Manifest, elevation: Float32Array, mask: Uint8Array): THREE.BufferGeometry {
  const spacing = manifest.spacing_m.x_east;
  const cells = manifest.width * manifest.height;
  // Cap effective vertex spacing for crisp mounds, bunker lips, and greens across all 18 holes.
  const targetSpacing = cells <= 1_000_000 ? 1 : Math.min(manifest.render_spacing_m, 2);
  const stride = Math.max(1, Math.round(targetSpacing / spacing));
  const cols = axisSamples(manifest.width, stride);
  const rows = axisSamples(manifest.height, stride);
  const positions = new Float32Array(cols.length * rows.length * 3);
  const uvs = new Float32Array(cols.length * rows.length * 2);
  const drawable = new Uint8Array(cols.length * rows.length);
  cols.forEach((col, cx) => {
    rows.forEach((row, ry) => {
      const vertex = ry * cols.length + cx;
      const cell = row * manifest.width + col;
      const known = mask[cell] === 1 && Number.isFinite(elevation[cell]);
      positions[vertex * 3] = col * spacing;
      positions[vertex * 3 + 1] = known ? elevation[cell] - manifest.base_elevation_m : 0;
      positions[vertex * 3 + 2] = row * spacing;
      uvs[vertex * 2] = (col + 0.5) / manifest.width;
      uvs[vertex * 2 + 1] = 1 - (row + 0.5) / manifest.height;
      drawable[vertex] = known ? 1 : 0;
    });
  });
  const indices: number[] = [];
  for (let ry = 0; ry < rows.length - 1; ry += 1) {
    for (let cx = 0; cx < cols.length - 1; cx += 1) {
      const i00 = ry * cols.length + cx;
      const i01 = i00 + 1;
      const i10 = i00 + cols.length;
      const i11 = i10 + 1;
      if (drawable[i00] && drawable[i01] && drawable[i10] && drawable[i11]) {
        indices.push(i00, i10, i01, i01, i10, i11);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// Compute a true full-resolution 1m tangent-space/object-space normal map from
// the real USGS DEM so every mound, bunker lip, ridge, and fairway contour catches
// crisp 1m sunlight detail even on zoomed-in shots.
function buildDemNormalTexture(
  manifest: Manifest,
  elevation: Float32Array,
  mask: Uint8Array,
  exaggeration: number,
): THREE.DataTexture {
  const w = manifest.width;
  const h = manifest.height;
  const dx = manifest.spacing_m.x_east;
  const dz = Math.abs(manifest.spacing_m.y_north);
  const data = new Uint8Array(w * h * 4);
  const heightAt = (r: number, c: number) => {
    const rr = Math.min(h - 1, Math.max(0, r));
    const cc = Math.min(w - 1, Math.max(0, c));
    const idx = rr * w + cc;
    if (mask[idx] !== 1 || !Number.isFinite(elevation[idx])) return null;
    return elevation[idx];
  };
  for (let r = 0; r < h; r += 1) {
    // Match Texture.flipY = true (row 0 = north -> top of UV -> stored at bottom row of DataTexture).
    const dstRow = h - 1 - r;
    for (let c = 0; c < w; c += 1) {
      const center = heightAt(r, c);
      let nx = 0;
      let ny = 1;
      let nz = 0;
      if (center != null) {
        const hl = heightAt(r, c - 1) ?? center;
        const hr = heightAt(r, c + 1) ?? center;
        const hn = heightAt(r - 1, c) ?? center;
        const hs = heightAt(r + 1, c) ?? center;
        const dhdx = ((hr - hl) * exaggeration) / (2 * dx);
        const dhdz = ((hs - hn) * exaggeration) / (2 * dz);
        // Slightly boost micro-relief shading so subtle contours read like putting greens.
        nx = -dhdx * 1.15;
        nz = -dhdz * 1.15;
        ny = 1;
        const inv = 1 / Math.hypot(nx, ny, nz);
        nx *= inv;
        ny *= inv;
        nz *= inv;
      }
      const o = (dstRow * w + c) * 4;
      // Direct object-space normal (x east, y up, z south) matching the terrain mesh.
      data[o] = Math.round((nx * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// Fine screen-space-faded turf grain shader matching CourseScene.tsx putting greens.
// Purely cosmetic color variation — never alters elevation or geometry.
function applyTurfDetailShader(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.vertexShader =
    "varying vec2 gsWorldXZ;\n" +
    shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\ngsWorldXZ = position.xz;");
  shader.fragmentShader =
    "varying vec2 gsWorldXZ;\n" +
    shader.fragmentShader.replace(
      "#include <color_fragment>",
      `#include <color_fragment>
      vec2 blade = floor(gsWorldXZ * 18.0);
      vec3 h1 = fract(blade.xyx * 0.1031);
      h1 += dot(h1, h1.yzx + 33.33);
      float fineGrain = fract((h1.x + h1.y) * h1.z) - 0.5;
      float microFade = 1.0 - smoothstep(0.05, 0.35, length(fwidth(gsWorldXZ)));
      // Subtle mowing-band modulation for crisp close-up grass feel.
      float stripe = sin((gsWorldXZ.x + gsWorldXZ.y * 0.35) * 1.1) * 0.5;
      float stripeFade = 1.0 - smoothstep(0.15, 0.9, length(fwidth(gsWorldXZ)));
      diffuseColor.rgb *= 1.0 + 0.14 * fineGrain * microFade + 0.035 * stripe * stripeFade;
      `,
    );
}

function TextureSharpener({ texture }: { texture: THREE.Texture }) {
  const { gl } = useThree();
  useEffect(() => {
    const maxAniso = gl.capabilities.getMaxAnisotropy();
    texture.anisotropy = Math.min(16, maxAniso);
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
  }, [gl, texture]);
  return null;
}

function CameraRig({
  topDown,
  manifest,
  exaggeration,
  cameraView,
  orbitFrameSeq,
  northResetSeq,
  orbitHoleBounds,
  gridBounds,
  zoomLimits,
  orbitNudgeSeq,
  orbitNudge,
  compassRef,
}: {
  topDown: boolean;
  manifest: Manifest;
  exaggeration: number;
  cameraView: CameraView;
  /** Incremented by Reset view so orbit reframes even when already in orbit mode. */
  orbitFrameSeq: number;
  /** Incremented by the compass control to snap heading to north without moving the target. */
  northResetSeq: number;
  /** When set, orbit targets the selected hole's polygons instead of the full grid. */
  orbitHoleBounds: LocalBoundsXZ | null;
  gridBounds: LocalBoundsXZ;
  zoomLimits: { minDistance: number; maxDistance: number };
  /** Incremented when arrow keys or − / = nudge the orbit camera. */
  orbitNudgeSeq: number;
  orbitNudge: OrbitKeyboardCommand | null;
  compassRef: RefObject<HTMLButtonElement | null>;
}) {
  const { camera, controls, size, gl } = useThree();
  const replay = useRef(0);
  const eyeYawOffset = useRef(0);
  const eyePitchOffset = useRef(0);
  const eyeDragging = useRef<{ id: number; x: number; y: number } | null>(null);
  useEffect(() => {
    if (cameraView.mode === "replay") replay.current = 0;
    if (cameraView.mode === "eye") {
      eyeYawOffset.current = 0;
      eyePitchOffset.current = 0;
    }
    const persp = camera as THREE.PerspectiveCamera;
    if (persp.isPerspectiveCamera) {
      const targetFov = cameraView.mode === "eye" ? 55 : 42;
      if (persp.fov !== targetFov) {
        persp.fov = targetFov;
        persp.updateProjectionMatrix();
      }
    }
  }, [cameraView, camera]);

  // Drag / swipe to look left, right, up, and down while standing in First-Person POV.
  useEffect(() => {
    if (cameraView.mode !== "eye") return;
    const dom = gl.domElement;
    const onDown = (e: PointerEvent) => {
      eyeDragging.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    const onMove = (e: PointerEvent) => {
      const d = eyeDragging.current;
      if (!d || d.id !== e.pointerId) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      d.x = e.clientX;
      d.y = e.clientY;
      eyeYawOffset.current += dx * 0.0045;
      eyePitchOffset.current = Math.max(-0.45, Math.min(0.55, eyePitchOffset.current + dy * 0.0035));
    };
    const onUp = (e: PointerEvent) => {
      if (eyeDragging.current?.id === e.pointerId) eyeDragging.current = null;
    };
    dom.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      dom.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [cameraView.mode, gl]);

  useEffect(() => {
    const orbit = controls as { enabled?: boolean } | null;
    if (orbit) orbit.enabled = cameraView.mode === "orbit";
  }, [cameraView.mode, controls]);

  // Intentional orbit reframes: orbitFrameSeq (reset, hole frame, top down), manifest change, or topDown.
  // orbitHoleBounds is read when those fire (not listed as a dep so empty-hole selection does not reframe).
  useEffect(() => {
    if (cameraView.mode !== "orbit") return;
    const orbit = controls as { target: THREE.Vector3; update: () => void } | null;
    const frame = orbitHoleBounds ? holeOrbitFrame(orbitHoleBounds, topDown) : courseOrbitFrame(manifest, topDown);
    if (orbitHoleBounds && topDown) {
      const span = Math.max(
        orbitHoleBounds.maxZ - orbitHoleBounds.minZ,
        ((orbitHoleBounds.maxX - orbitHoleBounds.minX) * size.height) / Math.max(1, size.width),
      );
      frame.position.y =
        Math.max(orbitHoleBounds.groundY == null ? 40 : 12, span * 1.8) + (orbitHoleBounds.groundY ?? 40);
      frame.target.y = orbitHoleBounds.groundY ?? 0;
    }
    camera.up.set(frame.up.x, frame.up.y, frame.up.z);
    camera.position.set(frame.position.x, frame.position.y, frame.position.z);
    camera.lookAt(frame.target.x, frame.target.y, frame.target.z);
    orbit?.target.set(frame.target.x, frame.target.y, frame.target.z);
    orbit?.update();
  }, [topDown, manifest, camera, controls, cameraView.mode, orbitFrameSeq]);

  useEffect(() => {
    if (cameraView.mode !== "orbit" || northResetSeq < 1) return;
    const orbit = controls as { target: THREE.Vector3; update: () => void } | null;
    const pose = northUpOrbitPose(
      orbit?.target.x ?? 0,
      orbit?.target.y ?? 0,
      orbit?.target.z ?? 0,
      camera.position.x,
      camera.position.y,
      camera.position.z,
      topDown,
    );
    camera.up.set(pose.up.x, pose.up.y, pose.up.z);
    camera.position.set(pose.position.x, pose.position.y, pose.position.z);
    camera.lookAt(orbit?.target.x ?? 0, orbit?.target.y ?? 0, orbit?.target.z ?? 0);
    orbit?.update();
  }, [northResetSeq, cameraView.mode, topDown, camera, controls]);

  useEffect(() => {
    if (cameraView.mode !== "orbit" || orbitNudgeSeq < 1 || !orbitNudge) return;
    if (orbitNudge.type !== "pan" && orbitNudge.type !== "zoom" && orbitNudge.type !== "rotate") return;
    const orbit = controls as { target: THREE.Vector3; update: () => void } | null;
    if (!orbit) return;
    if (orbitNudge.type === "rotate") {
      const rotatable = controls as { rotateLeft?: (angle: number) => void; update: () => void } | null;
      rotatable?.rotateLeft?.(orbitNudge.direction === "left" ? 0.4 : -0.4);
      rotatable?.update();
    } else if (orbitNudge.type === "pan") {
      const next = applyOrbitPanNudge(
        orbit.target.x,
        orbit.target.z,
        camera.position.x,
        camera.position.z,
        orbitNudge.deltaEastM,
        orbitNudge.deltaSouthM,
        gridBounds,
      );
      orbit.target.x = next.targetX;
      orbit.target.z = next.targetZ;
      camera.position.x = next.cameraX;
      camera.position.z = next.cameraZ;
    } else {
      const next = applyOrbitZoomDolly(
        orbit.target.x,
        orbit.target.y,
        orbit.target.z,
        camera.position.x,
        camera.position.y,
        camera.position.z,
        orbitNudge.direction,
        zoomLimits,
        orbitNudge.ratio,
      );
      camera.position.set(next.cameraX, next.cameraY, next.cameraZ);
    }
    orbit.update();
  }, [orbitNudgeSeq, orbitNudge, cameraView.mode, camera, controls, gridBounds, zoomLimits]);

  useFrame((_, delta) => {
    if (cameraView.mode === "orbit") {
      const orbit = controls as {
        target: THREE.Vector3;
        update: () => void;
      } | null;
      if (orbit) {
        const clamped = clampOrbitPanTarget(orbit.target.x, orbit.target.z, gridBounds);
        if (clamped.x !== orbit.target.x || clamped.z !== orbit.target.z) {
          const dx = clamped.x - orbit.target.x;
          const dz = clamped.z - orbit.target.z;
          orbit.target.x = clamped.x;
          orbit.target.z = clamped.z;
          camera.position.x += dx;
          camera.position.z += dz;
          orbit.update();
        }
        const heading = Math.round(
          orbitHeadingDegFromNorth(orbit.target.x, orbit.target.z, camera.position.x, camera.position.z, topDown),
        );
        const compass = compassRef.current;
        if (compass && compass.dataset.heading !== String(heading)) {
          compass.dataset.heading = String(heading);
          compass.style.transform = `rotate(${heading}deg)`;
        }
      }
    }
    if (cameraView.mode === "isometric") {
      camera.up.set(0, 1, 0);
      camera.position.set(cameraView.x + 220, 160, cameraView.z + 220);
      camera.lookAt(cameraView.x, 30, cameraView.z);
      const orbit = controls as { target: THREE.Vector3; enabled?: boolean } | null;
      if (orbit) {
        orbit.target.set(cameraView.x, 20, cameraView.z);
        orbit.enabled = false;
      }
      return;
    }
    if (cameraView.mode === "eye") {
      const povHeight = cameraView.eyeHeightM ?? DEFAULT_POV_HEIGHT_M;
      const eyeY = cameraView.groundY * exaggeration + povHeight;
      const hasTarget = cameraView.targetX != null && cameraView.targetZ != null;
      const baseYaw = hasTarget
        ? Math.atan2(cameraView.targetZ! - cameraView.z, cameraView.targetX! - cameraView.x)
        : (cameraView.aimDegFromEast * Math.PI) / 180;
      const dist = hasTarget
        ? Math.max(15, Math.hypot(cameraView.targetX! - cameraView.x, cameraView.targetZ! - cameraView.z))
        : 60;
      const targetWorldY = hasTarget && cameraView.targetY != null
        ? cameraView.targetY * exaggeration + 1.5
        : cameraView.groundY * exaggeration + 1.2;
      const basePitch = Math.atan2(targetWorldY - eyeY, dist);
      const yaw = baseYaw - eyeYawOffset.current;
      const pitch = Math.max(-0.65, Math.min(0.65, basePitch + eyePitchOffset.current));
      const lookDist = 60;
      const horiz = Math.cos(pitch) * lookDist;
      const lx = cameraView.x + Math.cos(yaw) * horiz;
      const lz = cameraView.z + Math.sin(yaw) * horiz;
      const ly = eyeY + Math.sin(pitch) * lookDist;
      camera.up.set(0, 1, 0);
      camera.position.set(cameraView.x, eyeY, cameraView.z);
      camera.lookAt(lx, ly, lz);
      const orbit = controls as { target: THREE.Vector3 } | null;
      orbit?.target.set(lx, ly, lz);
      return;
    }
    if (cameraView.mode !== "replay") return;
    replay.current = (replay.current + delta * 0.12) % 1;
    const pose = replayCameraPose(cameraView.points, replay.current);
    if (!pose) return;
    camera.up.set(0, 1, 0);
    camera.position.set(pose.position.x, pose.position.y, pose.position.z);
    camera.lookAt(pose.lookAt.x, pose.lookAt.y, pose.lookAt.z);
  });
  return null;
}

function FeatureOverlayMeshes({
  manifest,
  elevation,
  mask,
  features,
  onFeatureClick,
  overlayOpacity,
  depthTest = false,
}: {
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  features: ParsedFeaturePolygon[];
  onFeatureClick: (event: ThreeEvent<MouseEvent>) => void;
  overlayOpacity: number;
  depthTest?: boolean;
}) {
  const items = useMemo(
    () =>
      features
        .map((feature) => {
          const geometry = buildFeatureGeometry(manifest, elevation, mask, feature);
          if (!geometry) return null;
          const borderPts: [number, number, number][] = feature.rings.outer.map((pt) => [
            pt.x,
            localGroundYOffset(manifest, elevation, mask, pt.x, pt.y) + 0.19,
            pt.y,
          ]);
          if (borderPts.length >= 3) borderPts.push(borderPts[0]);
          const cls = feature.canonicalClass;
          const fillScale =
            cls === "rough" || cls === "deep_rough"
              ? 0.34
              : cls === "fairway"
                ? 0.42
                : cls === "bunker" || cls === "water"
                  ? 0.72
                  : 0.56;
          return {
            feature,
            geometry,
            borderPts,
            color: SURFACE_COLORS[cls],
            opacity: Math.min(0.65, overlayOpacity * fillScale * (depthTest ? 0.55 : 1)),
            showBorder: cls === "green" || cls === "fairway" || cls === "bunker" || cls === "water" || cls === "tee",
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null),
    [manifest, elevation, mask, features, overlayOpacity, depthTest],
  );
  if (!items.length) return null;
  return (
    <>
      {items.map(({ feature, geometry, borderPts, color, opacity, showBorder }) => (
        <group key={feature.id}>
          <mesh geometry={geometry} renderOrder={9} onClick={onFeatureClick}>
            <meshBasicMaterial
              color={color}
              transparent
              opacity={opacity}
              depthTest={depthTest}
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-1}
              polygonOffsetUnits={-2}
              side={THREE.DoubleSide}
            />
          </mesh>
          {showBorder && borderPts.length >= 4 && (
            <Line
              points={borderPts}
              color={color}
              lineWidth={feature.canonicalClass === "green" ? 1.8 : 1.15}
              transparent
              opacity={feature.canonicalClass === "bunker" || feature.canonicalClass === "water" ? 0.72 : 0.48}
              depthTest={depthTest}
              renderOrder={10}
            />
          )}
        </group>
      ))}
    </>
  );
}

function RoundTrace({
  manifest,
  elevation,
  mask,
  shot,
}: {
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  shot: HoleShotResult;
}) {
  const points = useMemo(() => {
    const path = buildShotPathPoints(shot, 12);
    return path.map((point) => {
      const y = localGroundYOffset(manifest, elevation, mask, point.x, point.z) + 0.4 + point.y;
      return new THREE.Vector3(point.x, y, point.z);
    });
  }, [manifest, elevation, mask, shot]);
  if (points.length < 2) return null;
  const rest = shot.rest;
  const restY = localGroundYOffset(manifest, elevation, mask, rest.local_x_m, rest.local_z_m) + 0.8;
  return (
    <>
      <Line points={points} color="#f0d48a" lineWidth={1} transparent opacity={0.35} />
      <mesh position={[rest.local_x_m, restY, rest.local_z_m]}>
        <sphereGeometry args={[1.6, 8, 8]} />
        <meshBasicMaterial color="#f26b5b" />
      </mesh>
    </>
  );
}

export function TerrainView({
  studio,
  greenZoom,
  manifest,
  elevation,
  mask,
  texture,
  exaggeration,
  topDown,
  featurePolygons,
  decisions,
  holeOverlaySelection,
  holeShot,
  holeShotCloud,
  storedTeeShot,
  roundShots,
  reviewShots = [],
  cameraView,
  orbitFrameSeq,
  northResetSeq,
  orbitHoleBounds,
  orbitNudgeSeq,
  orbitNudge,
  roundStart,
  roundAim,
  roundDistanceM,
  pin = null,
  landingNote = null,
  onPickRest,
  compassRef,
  onSample,
  overlayOpacity = 0.42,
  povPickBall = false,
}: {
  studio: CourseStudio;
  greenZoom: boolean;
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  texture: THREE.Texture;
  exaggeration: number;
  topDown: boolean;
  featurePolygons: ParsedFeaturePolygon[];
  decisions: DecisionLayers;
  holeOverlaySelection: HoleOverlaySelection;
  holeShot: HoleShotResult | null;
  holeShotCloud: HoleShotCloud | null;
  storedTeeShot: StoredTeeShotRecord | null;
  roundShots: HoleShotResult[];
  reviewShots?: HoleShotResult[];
  cameraView: CameraView;
  orbitFrameSeq: number;
  northResetSeq: number;
  orbitHoleBounds: LocalBoundsXZ | null;
  orbitNudgeSeq: number;
  orbitNudge: OrbitKeyboardCommand | null;
  roundStart: Sample | null;
  roundAim: Sample | null;
  roundDistanceM: number | null;
  pin?: Sample | null;
  landingNote?: string | null;
  onPickRest?: (index: number) => void;
  compassRef: RefObject<HTMLButtonElement | null>;
  onSample: (sample: Sample, meshElevation: number, surface: SurfacePick | null) => void;
  overlayOpacity?: number;
  povPickBall?: boolean;
}) {
  const geometry = useMemo(() => buildGeometry(manifest, elevation, mask), [manifest, elevation, mask]);
  const normalMap = useMemo(
    () => buildDemNormalTexture(manifest, elevation, mask, 1),
    [manifest, elevation, mask],
  );
  useEffect(() => () => normalMap.dispose(), [normalMap]);
  const initialFrame = useMemo(() => courseOrbitFrame(manifest, topDown), [manifest, topDown]);
  const gridBounds = useMemo(() => analysisGridBoundsXZ(manifest), [manifest]);
  const zoomLimits = useMemo(() => orbitZoomLimits(manifest, { fovDeg: 42 }), [manifest]);
  const visibleFeaturePolygons = useMemo(
    () => filterSurfacePolygonsForHoleView(featurePolygons, holeOverlaySelection),
    [featurePolygons, holeOverlaySelection],
  );

  function reportClick(event: ThreeEvent<MouseEvent>) {
    event.stopPropagation();
    if (event.delta >= 5) return;
    if (cameraView.mode === "eye" && !povPickBall) return;
    const localEast = event.point.x;
    const localSouth = event.point.z;
    if (studio.focused) {
      studio.pick([localEast, localSouth]);
      return;
    }
    const sample = sampleGrid(manifest, elevation, mask, localEast, localSouth);
    const meshElevation = event.point.y / exaggeration + manifest.base_elevation_m;
    const surface = pickSurfacePolygon(visibleFeaturePolygons, localEast, localSouth);
    onSample(sample, meshElevation, surface);
  }

  return (
    <Canvas
      dpr={[1, 2]}
      gl={{
        antialias: true,
        powerPreference: "high-performance",
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.05,
      }}
      camera={{
        fov: 42,
        near: 0.5,
        far: 30000,
        position: [initialFrame.position.x, initialFrame.position.y, initialFrame.position.z],
      }}
    >
      <TextureSharpener texture={texture} />
      <color attach="background" args={[studio.focused || cameraView.mode === "eye" ? "#a8cad6" : "#151d22"]} />
      {(studio.focused || cameraView.mode === "eye") && <fogExp2 attach="fog" args={["#d3e4e2", cameraView.mode === "eye" ? 0.00075 : 0.0011]} />}
      <hemisphereLight args={["#e4f3ff", "#2e3d2b", 0.72]} />
      <ambientLight intensity={0.28} />
      <directionalLight position={[-0.65, 1.05, -0.5]} intensity={1.38} color="#fff5e2" />
      {!studio.focused && (
        <>
          <CameraRig
            topDown={topDown}
            manifest={manifest}
            exaggeration={exaggeration}
            cameraView={cameraView}
            orbitFrameSeq={orbitFrameSeq}
            northResetSeq={northResetSeq}
            orbitHoleBounds={orbitHoleBounds}
            gridBounds={gridBounds}
            zoomLimits={zoomLimits}
            orbitNudgeSeq={orbitNudgeSeq}
            orbitNudge={orbitNudge}
            compassRef={compassRef}
          />
          <OrbitControls
            makeDefault
            enableDamping={false}
            maxPolarAngle={topDown ? Math.PI / 2 : Math.PI / 2 - 0.04}
            minPolarAngle={topDown ? Math.PI / 2 - 0.02 : 0}
            minDistance={zoomLimits.minDistance}
            maxDistance={zoomLimits.maxDistance}
          />
        </>
      )}
      <group scale={[1, exaggeration, 1]}>
        <mesh geometry={geometry} onClick={reportClick}>
          <meshStandardMaterial
            map={texture}
            normalMap={normalMap}
            normalMapType={THREE.ObjectSpaceNormalMap}
            normalScale={new THREE.Vector2(1.0, 1.0)}
            roughness={0.92}
            metalness={0}
            onBeforeCompile={applyTurfDetailShader}
          />
        </mesh>
        <CourseScene studio={studio} terrain={{ manifest, elevation, mask }} />
        {!studio.focused && cameraView.mode === "eye" && (
          <FirstPersonAimpointScene
            eye={cameraView}
            manifest={manifest}
            elevation={elevation}
            mask={mask}
            features={visibleFeaturePolygons}
            exaggeration={exaggeration}
          />
        )}
        {!studio.focused && (
          <>
            <FeatureOverlayMeshes
              manifest={manifest}
              elevation={elevation}
              mask={mask}
              features={visibleFeaturePolygons}
              onFeatureClick={reportClick}
              overlayOpacity={overlayOpacity}
              depthTest={cameraView.mode === "eye"}
            />
            {!greenZoom && cameraView.mode !== "eye" && (() => {
              let range: { startX: number; startZ: number; targetX: number; targetZ: number } | null = null;
              if (decisions.shotBrowser?.clubs.length) {
                const opt = decisions.shotBrowser.clubs.find((c) => c.isOptimal) ?? decisions.shotBrowser.clubs[0];
                range = {
                  startX: decisions.shotBrowser.start.x,
                  startZ: decisions.shotBrowser.start.z,
                  targetX: opt.aim.x,
                  targetZ: opt.aim.z,
                };
              } else if (decisions.plan) {
                const step = decisions.plan.trials[decisions.plan.side]?.shots[decisions.plan.index];
                const tgt = step?.decision?.aim ?? decisions.plan.aims[decisions.plan.side]?.target;
                if (step?.shot?.start && tgt) {
                  range = {
                    startX: step.shot.start.local_x_m,
                    startZ: step.shot.start.local_z_m,
                    targetX: tgt.x,
                    targetZ: tgt.z,
                  };
                }
              } else if (roundStart && (roundAim || pin)) {
                const tgt = roundAim ?? pin!;
                range = {
                  startX: roundStart.xEast,
                  startZ: roundStart.zSouth,
                  targetX: tgt.xEast,
                  targetZ: tgt.zSouth,
                };
              }
              return range ? (
                <OverheadAimRangeBar
                  {...range}
                  manifest={manifest}
                  elevation={elevation}
                  mask={mask}
                  features={visibleFeaturePolygons}
                />
              ) : null;
            })()}
            {!greenZoom && cameraView.mode !== "eye" && (
              <>
                <DecisionMap layers={decisions} grid={{ manifest, elevation, mask }} />
                {reviewShots.map((shot, index) => (
                  <RoundTrace
                    key={`review-${shot.hole}-${index}`}
                    manifest={manifest}
                    elevation={elevation}
                    mask={mask}
                    shot={shot}
                  />
                ))}
                {(holeShot || holeShotCloud) && (
                  <ShotOverlay
                    manifest={manifest}
                    elevation={elevation}
                    mask={mask}
                    shot={holeShot}
                    cloud={holeShotCloud}
                    showDots={decisions.showDots}
                    landingNote={landingNote}
                    onPickRest={onPickRest}
                  />
                )}
                {storedTeeShot && (
                  <StoredTeeShotMarkers manifest={manifest} elevation={elevation} mask={mask} record={storedTeeShot} />
                )}
                {!holeShot &&
                  roundShots.map((shot, index) => (
                    <RoundTrace
                      key={`${shot.hole}-${index}`}
                      manifest={manifest}
                      elevation={elevation}
                      mask={mask}
                      shot={shot}
                    />
                  ))}
              </>
            )}
            <RoundMapMarkers
              manifest={manifest}
              elevation={elevation}
              mask={mask}
              start={greenZoom ? null : roundStart}
              aim={greenZoom ? null : roundAim}
              distanceM={roundDistanceM}
              pin={pin}
            />
          </>
        )}
      </group>
      <mesh position={[initialFrame.target.x, 40, -50]} rotation={[-Math.PI / 2, 0, 0]}>
        <coneGeometry args={[14, 48, 10]} />
        <meshBasicMaterial color="#f0d48a" />
      </mesh>
    </Canvas>
  );
}
