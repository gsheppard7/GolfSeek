export type Point = [number, number];
export type Target = "ball" | "cup";
export type Positions = Record<Target, Point | null>;
export interface Grid {
  offset_m: Point;
  spacing_m: Point;
  mask: boolean[][];
}
export type View = { x: number; z: number; size: number };
export type Frame = [number, number, number, number, number];

export function projected([e,n]: Point, [x,z]: Point) {
  return { easting: e+x, northing: n-z };
}

export function valid(g: Grid, [x,z]: Point) {
  const c = (x-g.offset_m[0])/g.spacing_m[0];
  const r = (z-g.offset_m[1])/g.spacing_m[1];
  return [Math.floor(r), Math.ceil(r)-1].some(i =>
    [Math.floor(c), Math.ceil(c)-1].some(j => g.mask[i]?.[j] === true));
}

export function place(g: Grid, points: Positions, target: Target, p: Point): Positions {
  return {...points, [target]: valid(g,p) ? p : null};
}

export function fit(g: Grid): View {
  const w = g.mask[0].length*g.spacing_m[0], h = g.mask.length*g.spacing_m[1];
  const size = Math.max(w,h)*1.18;
  return {x:g.offset_m[0]+(w-size)/2, z:g.offset_m[1]+(h-size)/2, size};
}

export function at(v: View, u: number, t: number): Point {
  return [v.x+u*v.size, v.z+t*v.size];
}

export function zoom(v: View, [x,z]: Point, size: number): View {
  return {x:x+(v.x-x)*size/v.size, z:z+(v.z-z)*size/v.size, size};
}

export function downhill(dx: number, dz: number) {
  const grade = Math.hypot(dx,dz);
  return grade < .001 ? null : {x:-dx/grade, z:-dz/grade, percent:grade*100};
}

export function nudge([x,z]: Point, direction: string): Point {
  return [x+(direction==="East"?.1:direction==="West"?-.1:0),
          z+(direction==="South"?.1:direction==="North"?-.1:0)];
}

export function replayPoint(path: Frame[], seconds: number, reduced: boolean): Point {
  const i = reduced ? -1 : path.findIndex(row => row[3] >= seconds);
  const b = path[i < 0 ? path.length-1 : i];
  if (i <= 0) return [b[0],b[1]];
  const a = path[i-1], f = (seconds-a[3])/(b[3]-a[3]);
  return [a[0]+f*(b[0]-a[0]),a[1]+f*(b[1]-a[1])];
}

// Some servers finish solving after cancellation. Guard both settlement paths.
export function schedule<T>(delay: number, request: (signal: AbortSignal)=>Promise<T>,
  receive: (value:T)=>void, fail: (error:unknown)=>void) {
  const controller = new AbortController();
  const {signal} = controller;
  const timer = setTimeout(async () => {
    try {
      const result = await request(signal);
      if (!signal.aborted) receive(result);
    } catch (error) {
      if (!signal.aborted) fail(error);
    }
  },delay);
  return () => { clearTimeout(timer); controller.abort(); };
}

export function resetPractice(g:Grid, ball?:Point, cup?:Point) {
  const seed=(p?:Point):Point|null => p && valid(g,p) ? [...p] : null;
  return {points:{ball:seed(ball),cup:seed(cup)},speed:10,view:fit(g)};
}

export function hitTarget(points:Positions, selected:Target, p:Point, radius:number):Target {
  const distance=(k:Target)=>{
    const q=points[k];
    return q ? Math.hypot(q[0]-p[0],q[1]-p[1]) : Infinity;
  };
  const other=selected==="ball"?"cup":"ball";
  return points[selected] && distance(other)<Math.min(radius,distance(selected)) ? other : selected;
}
