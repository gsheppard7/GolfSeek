import type { SimulationCard } from "./caddieMap";
import { Html, Line } from "@react-three/drei";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { Manifest } from "./geo";
import { areaColors, dotIndexes, planColors, type XY, type Area } from "./outcomes";
import { localGroundYOffset, type HoleShotCloud, type HoleShotResult } from "./shot";
import type { PlanScene } from "./modes/PlanPanel";
import { StrategyZonesLayer } from "./StrategyZonesLayer";
import { OptimalZonesLayer } from "./OptimalZonesLayer";
import type { ZoneScene } from "./strategyZones";
import type { OptimalZonesResponse, ShotBrowserOverlay } from "./plannerApi";

export interface DecisionLayers {
  decision?: SimulationCard | null;
  zones: ZoneScene | null;
  optimalZones?: OptimalZonesResponse | null;
  shotBrowser?: ShotBrowserOverlay | null;
  showDots: boolean;
  plan: PlanScene | null;
  areas: Area[];
  active: number;
  onArea?: (index: number) => void;
  cursor: XY | null;
  selectedShot: HoleShotResult | null;
}

export type Grid = { manifest: Manifest; elevation: Float32Array; mask: Uint8Array };
function ground(g: Grid, p: XY) {
  return localGroundYOffset(g.manifest, g.elevation, g.mask, p.x, p.z);
}
const REST_DOT_COLORS: Record<string, string> = {
  green: "#d6ff6b",
  fairway: "#5ff28e",
  tee: "#64d8ab",
  rough: "#a5c9a8",
  deep_rough: "#b8a968",
  bunker: "#ffe14a",
  water: "#38a3ff",
  wetland: "#38a3ff",
  wetlands: "#38a3ff",
  cart_path: "#d6d6d6",
  unknown: "#e882e0",
};

export function Dots({ cloud, grid, onPick }: { cloud: HoleShotCloud; grid: Grid; onPick?: (i: number) => void }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const indexes = useMemo(() => dotIndexes(cloud.resting_local_x_m.length), [cloud]);
  const { manifest, elevation, mask } = grid;
  useLayoutEffect(() => {
    const obj = mesh.current;
    if (!obj) return;
    const transform = new THREE.Matrix4();
    const color = new THREE.Color();
    indexes.forEach((i, j) => {
      const x = cloud.resting_local_x_m[i],
        z = cloud.resting_local_z_m[i];
      obj.setMatrixAt(j, transform.makeTranslation(x, localGroundYOffset(manifest, elevation, mask, x, z) + 0.5, z));
      const surf = cloud.resting_surface?.[i] ?? "unknown";
      color.set(REST_DOT_COLORS[surf] ?? "#f5fff5");
      obj.setColorAt(j, color);
    });
    obj.instanceMatrix.needsUpdate = true;
    if (obj.instanceColor) obj.instanceColor.needsUpdate = true;
    obj.computeBoundingSphere();
  }, [indexes, cloud, manifest, elevation, mask]);
  if (!indexes.length) return null;
  return (
    <instancedMesh
      ref={mesh}
      args={[undefined, undefined, indexes.length]}
      renderOrder={15}
      onClick={
        onPick
          ? (e) => {
              if (e.instanceId != null) {
                e.stopPropagation();
                onPick(indexes[e.instanceId]);
              }
            }
          : undefined
      }
    >
      <sphereGeometry args={[cloud.model === "practice_putt" ? 0.045 : onPick ? 1.45 : 0.9, 10, 8]} />
      <meshBasicMaterial color="#ffffff" transparent opacity={0.92} depthTest={false} depthWrite={false} />
    </instancedMesh>
  );
}

function DropLine({ shot, grid, active }: { shot: HoleShotResult; grid: Grid; active: boolean }) {
  if (!shot.drop) return null;
  const pts = [shot.rest, shot.drop].map(
    (p) =>
      [p.local_x_m, ground(grid, { x: p.local_x_m, z: p.local_z_m }) + 0.65, p.local_z_m] as [number, number, number],
  );
  return (
    <>
      <Line
        points={pts}
        color="#ff8ead"
        dashed
        dashSize={0.8}
        gapSize={0.4}
        transparent
        lineWidth={2.5}
        depthTest={false}
        renderOrder={24}
      />
      <Html position={pts[1]} center zIndexRange={[26, 23]} style={{ pointerEvents: "none" }}>
        <span className={active ? "drop-label active" : "drop-label"}>{active ? "+1 drop" : "+1"}</span>
      </Html>
    </>
  );
}

export function DecisionMap({ layers, grid }: { layers: DecisionLayers; grid: Grid }) {
  const { areas, active, plan, cursor } = layers;
  const putting = plan?.trials[plan.side].shots[plan.index]?.phase === "Putt";
  return (
    <>
      {layers.decision && <DecisionLine card={layers.decision} grid={grid}/>}
      {layers.optimalZones && <OptimalZonesLayer data={layers.optimalZones} grid={grid} />}
      {layers.zones && <StrategyZonesLayer scene={layers.zones} grid={grid} />}
      {layers.shotBrowser && (
        <group>
          {layers.shotBrowser.clubs.map((entry, idx) => (
            <group key={idx}>
              <Line
                points={[
                  [layers.shotBrowser!.start.x, ground(grid, layers.shotBrowser!.start) + 0.65, layers.shotBrowser!.start.z],
                  [entry.target.x, ground(grid, entry.target) + 0.65, entry.target.z],
                ]}
                color={entry.color}
                dashed={!entry.isOptimal}
                dashSize={2.4}
                gapSize={1.4}
                lineWidth={entry.isOptimal ? 3.5 : 2.5}
                depthTest={false}
                transparent
                renderOrder={21}
              />
              <Html
                position={[entry.target.x, ground(grid, entry.target) + 0.9, entry.target.z]}
                center
                zIndexRange={[28, 22]}
                style={{ pointerEvents: "none" }}
              >
                <span className="aim-target" style={{ color: entry.color }}>
                  <b>{entry.label}</b>
                </span>
              </Html>
            </group>
          ))}
          {layers.shotBrowser.idealShot?.trajectory?.length ? (
            <Line
              points={layers.shotBrowser.idealShot.trajectory.map((p) => [p.x, p.y + 0.7, p.z] as [number, number, number])}
              color="#a7f760"
              lineWidth={4}
              depthTest={false}
              transparent
              renderOrder={25}
            />
          ) : null}
        </group>
      )}
      {areas.map((area, i) =>
        area.bands.map((band, j) => {
          const pts = band.points.map((p) => [p.x, ground(grid, p) + 0.45, p.z] as [number, number, number]);
          if (pts.length < 3) return null;
          const color = areaColors[i],
            selected = active === i;
          // Buffered convex hulls have a consistent winding, so a fan fills each band.
          const vertices = new Float32Array(pts.slice(2).flatMap((p, k) => [...pts[0], ...pts[k + 1], ...p]));
          return (
            <group key={i + "." + j}>
              <mesh
                renderOrder={11 - j}
                onClick={
                  layers.onArea
                    ? (e) => {
                        e.stopPropagation();
                        layers.onArea?.(i);
                      }
                    : undefined
                }
              >
                <bufferGeometry>
                  <bufferAttribute attach="attributes-position" args={[vertices, 3]} />
                </bufferGeometry>
                <meshBasicMaterial
                  color={color}
                  side={THREE.DoubleSide}
                  transparent
                  opacity={(selected ? 0.34 : 0.16) / (j + 1)}
                  depthTest={false}
                  depthWrite={false}
                />
              </mesh>
              <Line
                points={[...pts, pts[0]]}
                color={color}
                transparent
                opacity={selected ? 1 : 0.7}
                lineWidth={selected ? 2.6 : 1.4}
                dashed={j === 1}
                dashSize={2}
                gapSize={1}
                depthTest={false}
                renderOrder={14}
              />
            </group>
          );
        }),
      )}
      {!plan && areas[active] && (
        <mesh
          position={[areas[active].center.x, ground(grid, areas[active].center) + 1, areas[active].center.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          renderOrder={24}
        >
          <ringGeometry args={[1.3, 1.9, 32]} />
          <meshBasicMaterial color="#fff" side={THREE.DoubleSide} transparent depthTest={false} />
        </mesh>
      )}
      {!plan && layers.selectedShot?.drop && <DropLine shot={layers.selectedShot} grid={grid} active />}
      {plan?.trials.map((trial, i) => {
        if (plan.visibleSides && plan.visibleSides[i] === false) return null;
        const finalShot = trial.shots[trial.shots.length - 1]?.shot;
        const last = finalShot?.drop ?? finalShot?.rest;
        const selectedStep = trial.shots[plan.index];
        const decision = selectedStep?.decision;
        const target = decision?.aim ?? plan.aims[i].target;
        const start = selectedStep?.shot.start;
        return (
          <group key={i}>
            {target && start && plan.side === i && (decision || plan.index === 0) && (
              <>
                <Line
                  points={[
                    [start.local_x_m, ground(grid, { x: start.local_x_m, z: start.local_z_m }) + 0.55, start.local_z_m],
                    [target.x, ground(grid, target) + 0.55, target.z],
                  ]}
                  dashed
                  dashSize={3}
                  gapSize={2}
                  color={decision ? "#ffe28b" : planColors[i]}
                  lineWidth={2}
                  depthTest={false}
                  transparent
                  renderOrder={20}
                />
                <Html
                  position={[target.x, ground(grid, target) + 0.55, target.z]}
                  center
                  zIndexRange={[29, 27]}
                  style={{ pointerEvents: "none" }}
                >
                  <span
                    className={decision ? "aim-target auto-aim" : "aim-target"}
                    style={{ color: decision ? "#ffe28b" : planColors[i] }}
                  >
                    <b>
                      {decision
                        ? `Aim · ${decision.club}`
                        : `${i === 0 ? "A" : i === 1 ? "B" : "Opt"} · ${plan.aims[i].target?.surface ?? ""}`}
                    </b>
                  </span>
                </Html>
                {decision && (
                  <Html
                    position={[decision.target.x, ground(grid, decision.target) + 0.55, decision.target.z]}
                    center
                    zIndexRange={[26, 25]}
                    style={{ pointerEvents: "none" }}
                  >
                    <span className="median-mark" />
                  </Html>
                )}
              </>
            )}
            {trial.shots.map(({ shot }, j) => {
              const pts = shot.trajectory?.map((p) => [p.x, p.y + 0.5, p.z] as [number, number, number]);
              if (!pts?.length) return null;
              const selected = i === plan.side && j === plan.index;
              return (
                <group key={j}>
                  {shot.drop && <DropLine shot={shot} active={selected} grid={grid} />}
                  <Line
                    points={pts}
                    color={planColors[i]}
                    transparent
                    opacity={selected ? 1 : 0.82}
                    lineWidth={selected ? 4 : 2.5}
                    depthTest={false}
                    renderOrder={selected ? 22 : 19}
                    onClick={plan.shotNumber ? undefined : (e) => {
                      e.stopPropagation();
                      plan.choose(i, j);
                    }}
                  />
                  {plan.shotNumber ? (
                    <Html position={pts[pts.length - 1]} center zIndexRange={[22, 10]} style={{ pointerEvents: "none" }}>
                      <span className="step-marker" style={{ color: planColors[i] }}>
                        <span className="sr-only">Shot </span>{plan.shotNumber}
                      </span>
                    </Html>
                  ) : ((!putting && shot.model !== "practice_putt") || selected) && (
                    <Html position={pts[pts.length - 1]} center zIndexRange={[22, 10]}>
                      <button
                        className="step-marker"
                        style={{
                          borderColor: planColors[i],
                          color: planColors[i],
                          transform: putting
                            ? "translateY(-28px)"
                            : "translateX(" + (decision ? -24 : i ? 15 : -15) + "px)",
                        }}
                        aria-pressed={selected}
                        onClick={() => plan.choose(i, j)}
                      >
                        {plan.trials.length === 1 ? "" : i === 0 ? "A" : i === 1 ? "B" : "★"}
                        {j + 1}
                      </button>
                    </Html>
                  )}
                </group>
              );
            })}
            {trial.putts && last && last.surface_class !== "holed" && (
              <Line
                points={[
                  [last.local_x_m, ground(grid, { x: last.local_x_m, z: last.local_z_m }) + 0.6, last.local_z_m],
                  [plan.pin.x, ground(grid, plan.pin) + 0.6, plan.pin.z],
                ]}
                color={planColors[i]}
                transparent
                depthTest={false}
                dashed
                dashSize={0.6}
                gapSize={0.45}
                lineWidth={plan.side === i && plan.index === trial.shots.length ? 5 : 2}
                renderOrder={23}
              />
            )}
          </group>
        );
      })}
      {plan && putting && (
        <Html
          position={[plan.pin.x, ground(grid, plan.pin) + 0.5, plan.pin.z]}
          center
          zIndexRange={[9, 8]}
          style={{ pointerEvents: "none" }}
        >
          <span className="cup-marker" title="Pin">
            ⊕
          </span>
        </Html>
      )}
      {cursor && (
        <mesh position={[cursor.x, ground(grid, cursor) + 1, cursor.z]} renderOrder={26}>
          <sphereGeometry args={[putting ? 0.09 : 1.8, 12, 12]} />
          <meshBasicMaterial transparent color="#ff6882" depthTest={false} />
        </mesh>
      )}
    </>
  );
}

function DecisionLine({ card, grid }: { card: SimulationCard; grid: Grid }) {
  const [[x0,z0],[x1,z1]] = card.landing_window_xz;
  function segment([a,b]: number[], [c,d]: number[]): [number,number,number][] {
    return Array.from({length: 33}, (_,i) => {
      const x = a + (c-a)*i/32, z = b + (d-b)*i/32;
      return [x, ground(grid,{x,z}) + 0.85, z];
    });
  }
  const corners = [[x0,z0],[x1,z0],[x1,z1],[x0,z1],[x0,z0]];
  return <group>
    <Line points={segment(card.origin_xz,card.aim_xz)} color="#fff2a1" lineWidth={3}/>
    <Line points={corners.slice(1).flatMap((end,i) => segment(corners[i],end))} color="#59f5db" lineWidth={2}/>
  </group>;
}
