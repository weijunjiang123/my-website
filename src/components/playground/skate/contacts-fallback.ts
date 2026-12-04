import { BOARD_CONTACT, BOARD_FOOTPRINT, BOARD_PIVOT, SKATEBOARD, deckKickHeight } from "./types";

type Vector = { x: number; y: number; z: number };
type Axis = { normal: Vector; offset: number; velocity: number; extent: number };
type Pose = { heading: number; pitch: number; roll: number; flipAngle: number };
type Beam = { axis: "x" | "z"; cross: number; min: number; max: number; minTop: number; maxTop: number; radius: number; height?: number };
const axes = [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }];
const dot = (a: Vector, b: Vector) => a.x * b.x + a.y * b.y + a.z * b.z;
const scale = (v: Vector, factor: number) => ({ x: v.x * factor, y: v.y * factor, z: v.z * factor });
const subtract = (a: Vector, b: Vector) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });

function sweepSlabs(slabs: Axis[]) {
  let enter = -Infinity, exit = 1, depth = Infinity;
  let normal = axes[0], push = axes[0];
  for (const { normal: axis, offset, velocity, extent } of slabs) {
    const overlap = extent - Math.abs(offset);
    if (overlap < depth) {
      depth = overlap;
      push = scale(axis, Math.sign(offset) || -Math.sign(velocity) || 1);
    }
    if (Math.abs(velocity) < 1e-8) {
      if (overlap <= 0) return null;
      continue;
    }
    const first = (-extent - offset) / velocity, last = (extent - offset) / velocity;
    const entry = Math.min(first, last);
    if (entry > enter) {
      enter = entry;
      normal = scale(axis, -Math.sign(velocity));
    }
    exit = Math.min(exit, Math.max(first, last));
    if (enter > exit || exit < 0) return null;
  }
  if (depth > 0) return { time: 0, normal: push, depth };
  return enter >= -1e-8 && enter <= 1 ? { time: Math.max(0, enter), normal, depth: 0 } : null;
}

export function fallbackProp(
  start: { x: number; z: number }, move: { x: number; z: number },
  heading: number, halfWidth: number, halfLength: number,
  obstacle: { x: number; minZ: number; maxZ: number; halfWidth: number; radius?: number },
) {
  const c = Math.cos(heading), s = Math.sin(heading);
  const x = { x: c, y: 0, z: -s }, z = { x: s, y: 0, z: c };
  const halfZ = (obstacle.maxZ - obstacle.minZ) / 2;
  const position = { x: start.x - obstacle.x, y: 0, z: start.z - obstacle.minZ - halfZ };
  const delta = { ...move, y: 0 };
  return sweepSlabs([axes[0], axes[2], x, z].map(normal => ({
    normal, offset: dot(normal, position), velocity: dot(normal, delta),
    extent: (obstacle.radius ?? (Math.abs(normal.x) * obstacle.halfWidth + Math.abs(normal.z) * halfZ)) +
      Math.abs(dot(normal, x)) * halfWidth + Math.abs(dot(normal, z)) * halfLength,
  })));
}

const wheels = [-SKATEBOARD.wheelX, SKATEBOARD.wheelX].flatMap(x =>
  [-SKATEBOARD.axleZ, SKATEBOARD.axleZ].map(z => ({
    center: { x, y: SKATEBOARD.wheelRadius, z },
    half: { x: SKATEBOARD.wheelHalfWidth, y: SKATEBOARD.wheelRadius, z: SKATEBOARD.wheelRadius },
  })),
);
const deck = [[0, 0.34, 1], [-0.44, 0.095, 0.94], [0.44, 0.095, 0.94], [-0.55, 0.05, 0.68], [0.55, 0.05, 0.68]].map(([z, length, width]) => ({
  center: { x: 0, y: BOARD_PIVOT + deckKickHeight(z), z },
  half: { x: BOARD_FOOTPRINT.halfWidth * width, y: SKATEBOARD.thickness / 2, z: length },
}));
const trucks = [-SKATEBOARD.axleZ, SKATEBOARD.axleZ].map(z => ({
  center: { x: 0, y: BOARD_CONTACT.truck + SKATEBOARD.hangerRadius, z },
  half: { x: 0.108, y: SKATEBOARD.hangerRadius, z: SKATEBOARD.hangerRadius },
}));
const boardParts = [...deck, ...trucks, ...wheels];

export function fallbackBeam(beam: Beam, start: Vector, end: Vector, pose: Pose) {
  const cross = beam.axis === "x" ? "z" : "x";
  const thickness = beam.height ?? 2 * beam.radius;
  if (
    Math.min(start[beam.axis], end[beam.axis]) > beam.max + 0.75 ||
    Math.max(start[beam.axis], end[beam.axis]) < beam.min - 0.75 ||
    Math.min(start[cross], end[cross]) > beam.cross + beam.radius + 0.75 ||
    Math.max(start[cross], end[cross]) < beam.cross - beam.radius - 0.75 ||
    Math.max(start.y, end.y) < Math.min(beam.minTop, beam.maxTop) - thickness - 0.75 ||
    Math.min(start.y, end.y) > Math.max(beam.minTop, beam.maxTop) + 0.75
  ) return null;
  const { heading, pitch, roll, flipAngle } = pose;
  const c = Math.cos(heading), s = Math.sin(heading);
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  const cf = Math.cos(flipAngle), sf = Math.sin(flipAngle);
  const slope = (beam.maxTop - beam.minTop) / (beam.max - beam.min);
  const transform = (v: Vector) => {
    const fx = cf * v.x - sf * v.y, fy = sf * v.x + cf * v.y;
    const rx = cr * fx - sr * fy, ry = sr * fx + cr * fy;
    const y = cp * ry - sp * v.z, pz = sp * ry + cp * v.z;
    return { x: c * rx + s * pz, y, z: -s * rx + c * pz };
  };
  const pivot = { x: -c * sr * BOARD_PIVOT + s * sp * cr * BOARD_PIVOT,
    y: cp * cr * BOARD_PIVOT, z: s * sr * BOARD_PIVOT + c * sp * cr * BOARD_PIVOT };
  const [bx, by, bz] = axes.map(transform);
  const middle = (beam.min + beam.max) / 2;
  const center = { x: beam.axis === "x" ? middle : beam.cross,
    y: (beam.minTop + beam.maxTop - thickness) / 2, z: beam.axis === "z" ? middle : beam.cross };
  const delta = subtract(end, start);
  const halfLength = (beam.max - beam.min) / 2;
  const beamExtent = beam.axis === "x"
    ? [halfLength, thickness / 2, beam.radius]
    : [beam.radius, thickness / 2, halfLength];
  // Shear the sloped handrail into a horizontal section for the sweep.
  const planes = [axes[0], { x: beam.axis === "x" ? -slope : 0, y: 1, z: beam.axis === "z" ? -slope : 0 }, axes[2]];
  let first: (ReturnType<typeof sweepSlabs> & { point: Vector }) | null = null;
  for (const part of boardParts) {
    const offset = transform({ ...part.center, y: part.center.y - BOARD_PIVOT });
    const position = { x: start.x + pivot.x + offset.x, y: start.y + pivot.y + offset.y, z: start.z + pivot.z + offset.z };
    const fromCenter = subtract(position, center);
    const hit = sweepSlabs(planes.map((normal, i) => ({
      normal, offset: dot(normal, fromCenter), velocity: dot(normal, delta),
      extent: beamExtent[i] +
        Math.abs(dot(normal, bx)) * part.half.x + Math.abs(dot(normal, by)) * part.half.y + Math.abs(dot(normal, bz)) * part.half.z,
    })));
    if (hit && (!first || hit.time < first.time)) {
      const length = Math.hypot(hit.normal.x, hit.normal.y, hit.normal.z);
      first = { ...hit, depth: hit.depth / length, normal: scale(hit.normal, 1 / length),
        point: { x: position.x + delta.x * hit.time, y: position.y + delta.y * hit.time, z: position.z + delta.z * hit.time } };
    }
  }
  return first;
}
