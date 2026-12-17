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
  EYE_HEIGHT_M,
  eyeLookPoint,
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

function buildGeometry(manifest: Manifest, elevation: Float32Array, mask: Uint8Array): THREE.BufferGeometry {
  const spacing = manifest.spacing_m.x_east;
  const stride = Math.max(1, Math.round(manifest.render_spacing_m / spacing));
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

function CameraRig({
  topDown,
  manifest,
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
  const { camera, controls, size } = useThree();
  const replay = useRef(0);
  useEffect(() => {
    if (cameraView.mode === "replay") replay.current = 0;
  }, [cameraView]);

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
      const eyeY = cameraView.groundY + EYE_HEIGHT_M;
      camera.up.set(0, 1, 0);
      camera.position.set(cameraView.x, eyeY, cameraView.z);
      const look = eyeLookPoint(cameraView.x, cameraView.z, cameraView.groundY, cameraView.aimDegFromEast);
      camera.lookAt(look.x, look.y, look.z);
      const orbit = controls as { target: THREE.Vector3 } | null;
      orbit?.target.set(look.x, look.y, look.z);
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
}: {
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  features: ParsedFeaturePolygon[];
  onFeatureClick: (event: ThreeEvent<MouseEvent>) => void;
  overlayOpacity: number;
}) {
  const items = useMemo(
    () =>
      features
        .map((feature) => {
          const geometry = buildFeatureGeometry(manifest, elevation, mask, feature);
          if (!geometry) return null;
          return {
            feature,
            geometry,
            color: SURFACE_COLORS[feature.canonicalClass],
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null),
    [manifest, elevation, mask, features],
  );
  if (!items.length) return null;
  return (
    <>
      {items.map(({ feature, geometry, color }) => (
        <mesh key={feature.id} geometry={geometry} renderOrder={10} onClick={onFeatureClick}>
          <meshBasicMaterial
            color={color}
            transparent
            opacity={overlayOpacity}
            depthTest={false}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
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
}: {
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
}) {
  const geometry = useMemo(() => buildGeometry(manifest, elevation, mask), [manifest, elevation, mask]);
  const initialFrame = useMemo(() => courseOrbitFrame(manifest, topDown), [manifest, topDown]);
  const gridBounds = useMemo(() => analysisGridBoundsXZ(manifest), [manifest]);
  const zoomLimits = useMemo(() => orbitZoomLimits(manifest, { fovDeg: 42 }), [manifest]);
  const visibleFeaturePolygons = useMemo(
    () => filterSurfacePolygonsForHoleView(featurePolygons, holeOverlaySelection),
    [featurePolygons, holeOverlaySelection],
  );

  function reportClick(event: ThreeEvent<MouseEvent>) {
    event.stopPropagation();
    const localEast = event.point.x;
    const localSouth = event.point.z;
    const sample = sampleGrid(manifest, elevation, mask, localEast, localSouth);
    const meshElevation = event.point.y / exaggeration + manifest.base_elevation_m;
    const surface = pickSurfacePolygon(visibleFeaturePolygons, localEast, localSouth);
    onSample(sample, meshElevation, surface);
  }

  return (
    <Canvas
      dpr={[1, 1.5]}
      gl={{ antialias: false, powerPreference: "high-performance" }}
      camera={{
        fov: 42,
        near: 0.5,
        far: 30000,
        position: [initialFrame.position.x, initialFrame.position.y, initialFrame.position.z],
      }}
    >
      <color attach="background" args={["#14181c"]} />
      <ambientLight intensity={0.65} />
      <directionalLight position={[-0.6, 1.1, -0.45]} intensity={1.25} />
      <CameraRig
        topDown={topDown}
        manifest={manifest}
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
      <group scale={[1, exaggeration, 1]}>
        <mesh geometry={geometry} onClick={reportClick}>
          <meshStandardMaterial map={texture} roughness={1} metalness={0} />
        </mesh>
        <FeatureOverlayMeshes
          manifest={manifest}
          elevation={elevation}
          mask={mask}
          features={visibleFeaturePolygons}
          onFeatureClick={reportClick}
          overlayOpacity={overlayOpacity}
        />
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
        <RoundMapMarkers
          manifest={manifest}
          elevation={elevation}
          mask={mask}
          start={roundStart}
          aim={roundAim}
          distanceM={roundDistanceM}
          pin={pin}
        />
      </group>
      <mesh position={[initialFrame.target.x, 40, -50]} rotation={[-Math.PI / 2, 0, 0]}>
        <coneGeometry args={[14, 48, 10]} />
        <meshBasicMaterial color="#f0d48a" />
      </mesh>
    </Canvas>
  );
}
