export type Point = readonly [x: number, z: number];
export type CameraMode = "cab" | "chase" | "overview";

export const avenueCenters = [-60, 0, 60];
export const crossStreetCenters = [-128, -60, 12, 152];
export const lane = 2.75;
export const depot: Point = [29, 88];
export const construction: Point = [lane, -74];
export const destination: Point = [lane, -151];
export const blockedAt: Point = [lane, -43];
export const duration = 54;

export const chapters = [
  { at: 0, cue: 0, title: "配送出发", status: "从配送中心出发", instruction: "离开卸货区，驶入城市主干道。", camera: "chase" },
  { at: 7, cue: 11, title: "正常配送", status: "前往沿线配送站", instruction: "穿过办公街区，在沿线站点短暂停留。", camera: "cab" },
  { at: 19, cue: 23, title: "道路施工", status: "前方道路施工", instruction: "车辆在施工区前停车，等待调整配送路线。", camera: "chase" },
  { at: 25, cue: 28, title: "查看影响", status: "核对受影响的配送站", instruction: "俯看受阻路段与后续站点，确认需要绕行的范围。", camera: "overview" },
  { at: 31, cue: 35, title: "比较路线", status: "对比原路线与绕行路线", instruction: "原路线经过施工区，绕行路线从东侧支路接回。", camera: "overview" },
  { at: 38, cue: 41, title: "恢复配送", status: "沿模拟绕行路线继续配送", instruction: "车辆绕过施工路段，驶向剩余的配送站。", camera: "chase" },
] as const satisfies readonly { at: number; cue: number; title: string; status: string; instruction: string; camera: CameraMode }[];

export function chapterAt(time: number) {
  for (let index = chapters.length - 1; index > 0; index--)
    if (time >= chapters[index]!.at) return index;
  return 0;
}

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const between = (a: Point, b: Point, t: number): Point =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Round each intersection locally. The corner stays inside the shared road rectangle. */
export function makePath(nodes: readonly Point[], radius = 6) {
  const points: Point[] = [nodes[0]!];
  for (let i = 1; i < nodes.length - 1; i++) {
    const [before, vertex, after] = nodes.slice(i - 1, i + 2) as [Point, Point, Point];
    const trim = Math.min(radius, distance(before, vertex) / 2, distance(vertex, after) / 2);
    const entry = between(vertex, before, trim / distance(vertex, before));
    const exit = between(vertex, after, trim / distance(vertex, after));
    for (let step = 0; step <= 12; step++) {
      const t = step / 12;
      points.push(between(between(entry, vertex, t), between(vertex, exit, t), t));
    }
  }
  points.push(nodes[nodes.length - 1]!);
  const cumulative = [0];
  for (let i = 1; i < points.length; i++)
    cumulative.push(cumulative[i - 1]! + distance(points[i - 1]!, points[i]!));
  return { points, cumulative, length: cumulative.at(-1)! };
}

export type DrivePath = ReturnType<typeof makePath>;
export function pointAt(path: DrivePath, metres: number): Point {
  const offset = Math.max(0, Math.min(path.length, metres));
  let left = 0, right = path.points.length - 1;
  while (right - left > 1) {
    const centre = (left + right) >> 1;
    if (path.cumulative[centre]! <= offset) left = centre;
    else right = centre;
  }
  return between(path.points[left]!, path.points[right]!,
    (offset - path.cumulative[left]!) / (path.cumulative[right]! - path.cumulative[left]!));
}

export function poseAt(path: DrivePath, metres: number) {
  const p = pointAt(path, metres);
  const a = pointAt(path, metres - .45);
  const b = pointAt(path, metres + .45);
  return { x: p[0], z: p[1], heading: Math.atan2(b[0] - a[0], b[1] - a[1]) };
}

export const outbound = makePath([depot, [lane, 88], blockedAt]);
export const original = makePath([blockedAt, destination]);
export const bypass = makePath([
  blockedAt, [lane, -60 + lane], [60 + lane, -60 + lane],
  [60 + lane, -128 - lane], [lane, -128 - lane], destination,
], 7);

const beforeStop = outbound.length - 82;
const trajectory: readonly (readonly [time: number, metres: number, speed: number])[] = [
  [0, 0, 0], [2.2, 0, 0], [7, 29, 10], [12, beforeStop, 0],
  [13.8, beforeStop, 0], [19, outbound.length - 23, 9],
  [23, outbound.length, 0], [38, outbound.length, 0],
  [40, outbound.length, 0], [48, outbound.length + bypass.length * .58, 14],
  [53, outbound.length + bypass.length, 0], [duration, outbound.length + bypass.length, 0],
];

/** Cubic Hermite keyframes preserve speed between beats and provide exact dwell periods. */
export function sampleDelivery(time: number) {
  const seconds = Math.max(0, Math.min(time, duration));
  const i = trajectory.findIndex(([at]) => at >= seconds);
  const start = trajectory[Math.max(0, i - 1)]!;
  const end = trajectory[Math.max(1, i)]!;
  const span = end[0] - start[0];
  const t = (seconds - start[0]) / span;
  const t2 = t * t, t3 = t2 * t;
  const betweenStops = (2 * t3 - 3 * t2 + 1) * start[1] +
    (t3 - 2 * t2 + t) * span * start[2] + (-2 * t3 + 3 * t2) * end[1] +
    (t3 - t2) * span * end[2];
  const metres = Math.max(start[1], Math.min(end[1], betweenStops));
  const onBypass = metres > outbound.length;
  const path = onBypass ? bypass : outbound;
  const along = onBypass ? metres - outbound.length : metres;
  const pose = poseAt(path, along);
  return { ...pose, metres, steering: poseAt(path, along + 1.1).heading - pose.heading };
}
