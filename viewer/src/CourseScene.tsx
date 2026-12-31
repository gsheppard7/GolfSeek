import { Billboard, Html, Line, OrbitControls } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { Grid } from "./DecisionMap";
import { downhill, type Point } from "./greenExplorer";
import type { Coverage } from "./greenReaderApi";
import { localGroundYOffset } from "./shot";
import { positionAt, type Frame3 } from "./courseReplay";
import type { CourseStudio } from "./useCourseStudio";

type XYZ = [number, number, number];
type SceneProps = { studio: CourseStudio; terrain: Grid };
// Subtle surface grain keeps the analytical tint legible at putting distance.
// The material changes only colour. Elevations and breaks come from coverage.
function surfaceMaterial(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.vertexShader =
    "varying vec2 localXZ;\n" +
    shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nlocalXZ = position.xz;");
  shader.fragmentShader =
    "varying vec2 localXZ;\n" +
    shader.fragmentShader.replace(
      "#include <color_fragment>",
      `#include <color_fragment>
      vec2 cell = floor(localXZ * 170.);
      vec3 hash = fract(cell.xyx * .1031);
      hash += dot(hash, hash.yzx + 33.33);
      float grain = fract((hash.x + hash.y) * hash.z) - .5;
      float fade = 1. - smoothstep(.006, .027, length(fwidth(localXZ)));
      diffuseColor.rgb *= 1. + .42 * grain * fade;
    `,
    );
}

const overlay = { transparent: true, depthTest: false, depthWrite: false };
const ground = ({ manifest, elevation, mask }: Grid, x: number, z: number) =>
  localGroundYOffset(manifest, elevation, mask, x, z);

function greenGeometry(g: Coverage, base: number, slope: boolean) {
  const vertices: number[] = [],
    colors: number[] = [],
    indices: number[] = [],
    arrows: XYZ[] = [];
  const width = g.mask[0].length + 1;
  const [dx, dz] = g.spacing_m;
  const [x0, z0] = g.offset_m;
  const low = new THREE.Color("#216742"),
    high = new THREE.Color("#9cae3e");
  g.nodes.forEach((row, r) =>
    row.forEach(([height, gx, gz], c) => {
      const x = x0 + c * dx,
        z = z0 + r * dz,
        y = (height ?? base) - base;
      vertices.push(x, y, z);
      const d = downhill(gx ?? 0, gz ?? 0);
      const color = low.clone().lerp(high, slope ? Math.min(1, (d?.percent ?? 0) / 5) : 0.2);
      colors.push(color.r, color.g, color.b);
      if (!g.mask[r]?.[c]) return;
      const i = r * width + c;
      indices.push(i, i + width, i + 1, i + 1, i + width, i + width + 1);
      if (!d || c % Math.ceil(3 / dx) || r % Math.ceil(3 / dz)) return;
      const at = (a: number, b: number): XYZ => [
        x + dx / 2 + a * d.x - b * d.z,
        y + 0.03,
        z + dz / 2 + a * d.z + b * d.x,
      ];
      arrows.push(at(-0.47, 0), at(0.47, 0), at(0.47, 0), at(0.1, 0.24), at(0.47, 0), at(0.1, -0.24));
    }),
  );
  const contours = g.contours.flatMap(([h, ...ends]) => ends.map(([x, z]): XYZ => [x, h - base + 0.01, z]));
  return {
    vertices: new Float32Array(vertices),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
    arrows,
    contours,
  };
}

function GreenSurface({ g, base, studio: s }: { g: Coverage; base: number; studio: CourseStudio }) {
  const { slope, speed, stimp } = s.options;
  const geo = useMemo(() => greenGeometry(g, base, slope), [g, base, slope]);
  const b = s.bounds!;
  const pin = s.points.cup;
  function pick(e: ThreeEvent<MouseEvent>) {
    e.stopPropagation();
    if (e.delta < 5) s.pick([e.point.x, e.point.z]);
  }
  return (
    <>
      {(slope || s.focused) && (
        <mesh renderOrder={16} onClick={s.editing ? pick : undefined}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[geo.vertices, 3]} />
            <bufferAttribute attach="attributes-color" args={[geo.colors, 3]} />
            <bufferAttribute attach="index" args={[geo.indices, 1]} />
          </bufferGeometry>
          <meshBasicMaterial
            vertexColors
            onBeforeCompile={surfaceMaterial}
            side={THREE.DoubleSide}
            {...overlay}
            opacity={s.focused ? 0.91 : 0.68}
          />
        </mesh>
      )}
      {slope && geo.contours.length > 0 && (
        <Line
          segments
          points={geo.contours}
          color="#e5ffb4"
          lineWidth={1}
          {...overlay}
          opacity={s.view === "line" && s.focused ? 0.23 : 0.58}
          renderOrder={17}
        />
      )}
      {slope && geo.arrows.length > 0 && (
        <Line
          segments
          points={geo.arrows}
          color="#efffed"
          lineWidth={1.6}
          {...overlay}
          opacity={s.view === "line" && s.focused ? 0.4 : 0.95}
          renderOrder={18}
        />
      )}
      {speed && !s.focused && (
        <Html
          center
          zIndexRange={[29, 28]}
          style={{ pointerEvents: "none" }}
          position={[
            pin?.[0] ?? b.x + b.size / 2,
            g.nodes.flat().find((n) => n[0] != null)![0]! - base + 1,
            pin?.[1] ?? b.z + b.size / 2,
          ]}
        >
          <span className="gs-stimp-tag">Stimp {stimp} ft · assumed</span>
        </Html>
      )}
    </>
  );
}

function Cup({ terrain, point, flag }: { terrain: Grid; point: Point; flag: boolean }) {
  const [x, z] = point;
  const flagGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    // Classic pennant golf flag attached along x=0, extending gently right (+x).
    const verts = new Float32Array([
      0, 0.22, 0,
      0.56, 0.02, 0.04,
      0, -0.18, 0,
    ]);
    g.setAttribute("position", new THREE.BufferAttribute(verts, 3));
    g.computeVertexNormals();
    return g;
  }, []);
  return (
    <group position={[x, ground(terrain, x, z) + 0.014, z]}>
      {/* Dark recessed cup + white cup liner rim */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={42}>
        <circleGeometry args={[0.054, 40]} />
        <meshBasicMaterial color="#07130c" depthTest={true} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, 0]} renderOrder={43}>
        <ringGeometry args={[0.052, 0.068, 40]} />
        <meshBasicMaterial color="#f5f8f5" depthTest={true} side={THREE.DoubleSide} />
      </mesh>
      {flag && (
        <group>
          {/* Metallic cup ferrule base */}
          <mesh position={[0, 0.07, 0]} renderOrder={44}>
            <cylinderGeometry args={[0.02, 0.024, 0.14, 12]} />
            <meshStandardMaterial color="#cfd8dc" metalness={0.65} roughness={0.28} />
          </mesh>
          {/* Tapered fiberglass flagstick (standard ~7 ft / 2.13 m) */}
          <mesh position={[0, 1.07, 0]} renderOrder={44}>
            <cylinderGeometry args={[0.011, 0.017, 2.13, 12]} />
            <meshStandardMaterial color="#f4f6f2" roughness={0.4} metalness={0.05} />
          </mesh>
          {/* Red-white top visibility band */}
          <mesh position={[0, 1.66, 0]} renderOrder={44}>
            <cylinderGeometry args={[0.013, 0.014, 0.22, 12]} />
            <meshStandardMaterial color="#e84c3d" roughness={0.5} />
          </mesh>
          {/* Gold finial cap */}
          <mesh position={[0, 2.15, 0]} renderOrder={45}>
            <sphereGeometry args={[0.024, 12, 10]} />
            <meshStandardMaterial color="#f2c94c" metalness={0.5} roughness={0.3} />
          </mesh>
          {/* Realistic 3D pennant flag */}
          <Billboard lockX lockZ position={[0, 1.92, 0]}>
            <mesh geometry={flagGeo} renderOrder={45}>
              <meshStandardMaterial
                color="#e84c3d"
                emissive="#5c140f"
                side={THREE.DoubleSide}
                roughness={0.65}
              />
            </mesh>
          </Billboard>
        </group>
      )}
    </group>
  );
}

function ReadLines({ studio: s, terrain }: SceneProps) {
  const read = s.read!;
  const [x, z] = read.ball_m;
  const [tx, tz] = read.aim_m;
  const length = Math.hypot(tx - x, tz - z);
  // A straight plan bearing draped over the analysis surface, including aim points beyond the cup.
  const aim = Array.from({ length: 41 }, (_, i): XYZ => {
    const a = x + ((tx - x) * i) / 40,
      b = z + ((tz - z) * i) / 40;
    return [a, ground(terrain, a, b) + 0.018, b];
  });
  const roll = read.replay.trajectory.map(([a, b, h]): XYZ => [a, h - terrain.manifest.base_elevation_m + 0.019, b]);
  return (
    <>
      <Line
        points={aim}
        {...overlay}
        color="#52370a"
        opacity={0.7}
        dashed
        dashSize={length / 28}
        gapSize={length / 55}
        lineWidth={5}
        renderOrder={37}
      />
      <Line
        points={aim}
        {...overlay}
        color="#ffdb69"
        dashed
        dashSize={length / 28}
        gapSize={length / 55}
        lineWidth={3}
        renderOrder={38}
      />
      <Line points={roll} {...overlay} color="#baff22" opacity={0.35} lineWidth={12} renderOrder={39} />
      <Line points={roll} {...overlay} color="#e5ff91" lineWidth={4} renderOrder={40} />
      {/* Glowing Aimpoint target ring + vertical aim stake right on the read line */}
      <group position={aim.at(-1)}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={41}>
          <ringGeometry args={[0.045, 0.088, 32]} />
          <meshBasicMaterial {...overlay} color="#ffe072" side={THREE.DoubleSide} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={41}>
          <circleGeometry args={[0.024, 20]} />
          <meshBasicMaterial {...overlay} color="#fff9db" side={THREE.DoubleSide} />
        </mesh>
        <Line
          points={[
            [0, 0, 0],
            [0, 0.58, 0],
          ]}
          {...overlay}
          color="#ffe072"
          lineWidth={3}
          renderOrder={42}
        />
        <mesh position={[0, 0.6, 0]} renderOrder={42}>
          <sphereGeometry args={[0.032, 12, 10]} />
          <meshBasicMaterial {...overlay} color="#ffe072" />
        </mesh>
      </group>
    </>
  );
}

function Director({ studio: s, terrain }: SceneProps) {
  const { camera, size } = useThree();
  const orbit = useRef<React.ElementRef<typeof OrbitControls>>(null);
  const ball = useRef<THREE.Mesh>(null);
  const shadow = useRef<THREE.Mesh>(null);
  const { clip, clock, view, frame, bounds, points } = s;
  const follow = view === "follow";
  const path = clip?.path;
  const first = path?.[0],
    last = path?.at(-1);
  const dx = first && last ? last.x - first.x : 0,
    dz = first && last ? last.z - first.z : 0;
  const span = Math.hypot(dx, dz) || 1;
  const ux = dx / span,
    uz = dx || dz ? dz / span : -1;
  const green = view === "green";
  const sidePanel = s.editing && size.width >= 1000;
  const margin = Math.max(1, size.height / (size.width - (sidePanel ? 380 : 0)));
  const coords = JSON.stringify(points);
  useLayoutEffect(() => {
    const lens = camera as THREE.PerspectiveCamera;
    const old = lens.near;
    lens.near = 0.025;
    // Keep the ball and cup in the visible part of the canvas as the controls move.
    const dx = sidePanel ? 190 : 0;
    const dy = sidePanel ? 0 : size.height * (s.editing ? 0.145 : 0.08);
    lens.setViewOffset(size.width, size.height, dx, dy, size.width, size.height);
    return () => {
      lens.near = old;
      lens.clearViewOffset();
    };
  }, [camera, sidePanel, s.editing, size.width, size.height]);
  useLayoutEffect(() => {
    const controls = orbit.current;
    if (!controls || follow) return;
    const target = controls.target;
    camera.up.set(0, 1, 0);
    if (view === "green" && bounds) {
      const x = bounds.x + bounds.size / 2,
        z = bounds.z + bounds.size / 2;
      target.set(x, ground(terrain, x, z), z);
      const d = bounds.size * Math.max(margin, sidePanel ? 1 : 1.22);
      camera.position.set(x, target.y + d * 1.2, z + d * 0.94);
    } else if (view === "line" && ((points.ball && points.cup) || (first && last))) {
      // Realistic first-person putting crouch right behind the ball looking down the aimpoint line.
      const [x, z] = first ? [first.x, first.z] : points.ball!;
      const [a, b] = last ? [last.x, last.z] : points.cup!;
      const d = Math.hypot(a - x, b - z) || 1;
      const dxn = (a - x) / d;
      const dzn = (b - z) / d;
      const ballY = ground(terrain, x, z);
      const cupY = ground(terrain, a, b);
      const back = Math.min(3.4, Math.max(1.5, d * 0.28));
      const camX = x - dxn * back;
      const camZ = z - dzn * back;
      const camGroundY = ground(terrain, camX, camZ);
      const crouchY = Math.min(1.55, Math.max(0.88, d * 0.14));
      const aimMidX = clip?.aim ? (a + clip.aim[0]) * 0.5 : a;
      const aimMidZ = clip?.aim ? (b + clip.aim[1]) * 0.5 : b;
      target.set(aimMidX, cupY + 0.12, aimMidZ);
      camera.position.set(camX, Math.max(camGroundY + 0.72, ballY + crouchY), camZ);
    } else if (view === "tee" && first && last) {
      const back = Math.min(24, Math.max(8, span * 0.14));
      target.set(first.x + ux * Math.min(span * 0.55, 110), first.y + 8, first.z + uz * Math.min(span * 0.55, 110));
      camera.position.set(first.x - ux * back, ground(terrain, first.x - ux * back, first.z - uz * back) + 4.2, first.z - uz * back);
    } else if (view === "landing" && first && last) {
      const impact =
        clip?.rollStartT != null ? positionAt(path!, clip.rollStartT) : last;
      const rollSpan = Math.max(10, Math.hypot(last.x - impact.x, last.z - impact.z));
      const midX = (impact.x + last.x) * 0.5;
      const midZ = (impact.z + last.z) * 0.5;
      const midY = ground(terrain, midX, midZ);
      const dist = Math.min(72, Math.max(18, rollSpan * 2.1));
      target.set(midX, midY + 0.6, midZ);
      camera.position.set(midX - ux * dist * 0.7 - uz * dist * 0.55, midY + dist * 0.58, midZ - uz * dist * 0.7 + ux * dist * 0.55);
    } else if (first && last) {
      target.set((first.x + last.x) / 2, (first.y + last.y) / 2 + span * 0.055, (first.z + last.z) / 2);
      const d = Math.max(4, span * 1.55 * margin);
      camera.position.set(target.x - uz * d, target.y + d * 0.35, target.z + ux * d);
    }
    controls.update();
  }, [frame, view, clip, size.width, size.height, camera, s.grid, view === "line" ? coords : ""]);

  useFrame((_, dt) => {
    if (!ball.current) return;
    if (!path || !clip || !last) {
      ball.current.visible = !!points.ball;
      return;
    }
    if (clock.playing) {
      clock.seconds += Math.min(dt, 0.25) * s.rate;
      if (clock.seconds >= last.t + 0.9) {
        clock.playing = false;
        clock.seconds = last.t;
        if (s.index + 1 < s.clips.length) s.select(s.index + 1);
      }
    }
    const p = positionAt(path, clock.seconds);
    const r = clip.putt ? 0.031 : Math.min(0.3, Math.max(0.055, span * 0.002));
    ball.current.position.set(p.x, p.y + r, p.z);
    if (follow) {
      const back = Math.min(17, Math.max(2, span * 0.085));
      const x = p.x - back * ux - back * 0.21 * uz,
        z = p.z - back * uz + back * 0.21 * ux;
      camera.up.set(0, 1, 0);
      camera.position.set(x, Math.max(ground(terrain, x, z) + 1.6, p.y + back * 0.42), z);
      camera.lookAt(p.x + ux * back * 0.2, p.y, p.z + uz * back * 0.2);
    }
    const radius = Math.max(r, camera.position.distanceTo(ball.current.position) * 0.006);
    ball.current.scale.setScalar(radius);
    if (shadow.current) {
      shadow.current.position.set(p.x, ground(terrain, p.x, p.z) + 0.01, p.z);
      shadow.current.scale.setScalar(radius * 1.35);
    }
    ball.current.visible = !clip.aim || clock.seconds < last.t;
    if (shadow.current) shadow.current.visible = ball.current.visible;
  });
  const start = points.ball;
  const split = useMemo(() => {
    if (!path || !path.length || clip?.putt) return null;
    const rollT = clip?.rollStartT;
    const air: XYZ[] = [];
    const roll: XYZ[] = [];
    let apexPt: { p: Frame3; agl: number } | null = null;
    let impactPt: Frame3 | null = null;
    for (const pt of path) {
      const xyz: XYZ = [pt.x, pt.y + 0.08, pt.z];
      const agl = pt.y - ground(terrain, pt.x, pt.z);
      if (!apexPt || agl > apexPt.agl) apexPt = { p: pt, agl };
      if (rollT == null || pt.t <= rollT + 0.02) {
        air.push(xyz);
        impactPt = pt;
      }
      if (rollT != null && pt.t >= rollT - 0.02) {
        roll.push([pt.x, ground(terrain, pt.x, pt.z) + 0.09, pt.z]);
      }
    }
    return { air, roll, apexPt, impactPt };
  }, [path, clip?.putt, clip?.rollStartT, terrain]);

  return (
    <>
      <OrbitControls
        ref={orbit}
        enabled={!follow}
        enableDamping={false}
        minDistance={0.45}
        maxPolarAngle={Math.PI * 0.47}
      />
      {/* Airborne carry arc with soft glow + crisp bright core */}
      {path && !clip?.aim && split && split.air.length >= 2 && (
        <>
          <Line points={split.air} {...overlay} lineWidth={9} color="#ffe072" opacity={0.22} renderOrder={37} />
          <Line points={split.air} {...overlay} lineWidth={3.4} color="#fff7bf" opacity={0.98} renderOrder={39} />
        </>
      )}
      {/* Bounce & ground rollout trail curving along the real terrain/green slope */}
      {path && !clip?.aim && split && split.roll.length >= 2 && (
        <>
          <Line points={split.roll} {...overlay} lineWidth={7} color="#34c9ff" opacity={0.32} renderOrder={38} />
          <Line points={split.roll} {...overlay} lineWidth={3} color="#7ef1ff" opacity={0.98} renderOrder={40} />
        </>
      )}
      {/* Fallback line for putts or unsplit clips */}
      {path && !clip?.aim && !split && (
        <Line
          points={path.map((p) => [p.x, p.y + 0.04, p.z] as XYZ)}
          {...overlay}
          lineWidth={3}
          color="#cdff72"
          renderOrder={39}
        />
      )}
      {/* Impact ring & Carry label */}
      {split?.impactPt && last && split.roll.length >= 2 && (
        <group position={[split.impactPt.x, ground(terrain, split.impactPt.x, split.impactPt.z) + 0.06, split.impactPt.z]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={41}>
            <ringGeometry args={[0.55, 0.9, 32]} />
            <meshBasicMaterial {...overlay} color="#ffe072" opacity={0.95} />
          </mesh>
          <Html center position={[0, 1.8, 0]} zIndexRange={[26, 22]} style={{ pointerEvents: "none" }}>
            <span className="cs-marker-pill">
              Carry {Math.round((clip?.carryM ?? 0) / 0.9144)} yd
            </span>
          </Html>
        </group>
      )}
      {/* Apex height badge */}
      {split?.apexPt && split.apexPt.agl > 3 && (
        <Html
          center
          position={[split.apexPt.p.x, split.apexPt.p.y + 2.2, split.apexPt.p.z]}
          zIndexRange={[25, 21]}
          style={{ pointerEvents: "none" }}
        >
          <span className="cs-marker-pill cs-marker-pill--apex">
            Apex {Math.round(split.apexPt.agl * 3.28084)} ft
          </span>
        </Html>
      )}
      {/* Rest marker & total/roll label */}
      {last && !clip?.putt && !clip?.aim && (
        <group position={[last.x, ground(terrain, last.x, last.z) + 0.08, last.z]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={42}>
            <ringGeometry args={[0.4, 0.85, 32]} />
            <meshBasicMaterial {...overlay} color="#5ff28e" opacity={0.95} />
          </mesh>
          <Html center position={[0, 2.2, 0]} zIndexRange={[27, 23]} style={{ pointerEvents: "none" }}>
            <span className="cs-marker-pill cs-marker-pill--rest">
              Total {Math.round((clip?.totalM ?? clip?.carryM ?? 0) / 0.9144)} yd
              {clip?.rollM != null && clip.rollM >= 0.4 ? ` (+${Math.round(clip.rollM / 0.9144)} roll)` : ""}
            </span>
          </Html>
        </group>
      )}
      {path && (
        <mesh ref={shadow} rotation={[-Math.PI / 2, 0, 0]} renderOrder={46}>
          <circleGeometry args={[1, 24]} />
          <meshBasicMaterial {...overlay} color="#071508" opacity={0.55} />
        </mesh>
      )}
      {(path || start) && (
        <mesh
          ref={ball}
          renderOrder={48}
          position={start ? [start[0], ground(terrain, ...start) + 0.04, start[1]] : [0, 0, 0]}
          scale={green ? 0.24 : 0.05}
        >
          <sphereGeometry args={[1, 32, 20]} />
          <meshStandardMaterial {...overlay} color="white" emissive="#999999" />
        </mesh>
      )}
    </>
  );
}

export function CourseScene({ studio: s, terrain }: SceneProps) {
  const showRead = !s.replay || !!s.clip?.aim;
  return (
    <>
      {s.grid && <GreenSurface g={s.grid} base={terrain.manifest.base_elevation_m} studio={s} />}
      {s.read && showRead && <ReadLines studio={s} terrain={terrain} />}
      {!s.focused && (s.book || s.read) && (
        <>
          {s.points.cup && <Cup point={s.points.cup} terrain={terrain} flag />}
          {s.points.ball && (
            <mesh
              position={[s.points.ball[0], ground(terrain, ...s.points.ball) + 0.2, s.points.ball[1]]}
              renderOrder={48}
            >
              <sphereGeometry args={[0.23, 20, 12]} />
              <meshBasicMaterial {...overlay} color="white" />
            </mesh>
          )}
        </>
      )}
      {s.focused && (
        <>
          {s.points.cup && <Cup point={s.points.cup} terrain={terrain} flag />}
          <Director studio={s} terrain={terrain} />
        </>
      )}
    </>
  );
}
