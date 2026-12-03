import type { Rotation, Shape, Vector } from "@dimforge/rapier3d-compat";
import { BOARD_FOOTPRINT, BOARD_PIVOT, SKATEBOARD, deckKickHeight } from "./types";
import { fallbackBeam, fallbackProp } from "./contacts-fallback";

type Rapier = typeof import("@dimforge/rapier3d-compat");
type PlaneVector = { x: number; z: number };
export type ContactHit = { time: number; normal: PlaneVector; depth: number };
type BeamHit = { time: number; normal: Vector; depth: number; point: Vector };
type BoardPose = {
  heading: number;
  pitch: number;
  roll: number;
  flipAngle: number;
};
type BeamShape = { shape: Shape; center: Vector };
export type RailBeam = {
  axis: "x" | "z";
  min: number;
  max: number;
  minTop: number;
  maxTop: number;
  radius: number;
  height?: number;
  solid?: BeamShape;
};

let rapier: Rapier | undefined;
let initialising: Promise<void> | undefined;

export function prepareSkatePhysics(touch = false) {
  return (initialising ??= (async () => {
    let cancelTimeout: (() => void) | undefined;
    const load = import("@dimforge/rapier3d-compat").then(async module => {
      await module.init();
      return module;
    });
    try {
      rapier = touch ? await Promise.race([
        load,
        new Promise<undefined>(resolve => {
          const timer = setTimeout(resolve, 2400);
          cancelTimeout = () => clearTimeout(timer);
        }),
      ]) : await load;
    } catch (error) {
      if (!touch) {
        initialising = undefined;
        throw error;
      }
    } finally {
      cancelTimeout?.();
    }
  })());
}

const contactSkin = 0.0018;
const fixedRotation = { x: 0, y: 0, z: 0, w: 1 };
const still = { x: 0, y: 0, z: 0 };
const plane = ({ x, z }: PlaneVector): Vector => ({ x, y: 0, z });

/**
 * Rideable surfaces supply vertical wheel support. Rapier sweeps the board's
 * oriented footprint against the active cross-section of each solid prop.
 */
export function sweepProp(
  start: PlaneVector,
  movement: PlaneVector,
  angle: number,
  halfWidth: number,
  halfLength: number,
  obstacle: {
    x: number;
    minZ: number;
    maxZ: number;
    halfWidth: number;
    radius?: number;
  },
): ContactHit | null {
  if (!rapier) return fallbackProp(start, movement, angle, halfWidth, halfLength, obstacle);
  const halfDepth = (obstacle.maxZ - obstacle.minZ) / 2;
  const center = { x: obstacle.x, y: 0, z: obstacle.minZ + halfDepth };
  const reach = Math.hypot(halfWidth, halfLength);
  if (
    Math.abs(start.x - center.x) >
      obstacle.halfWidth + reach + Math.abs(movement.x) ||
    Math.abs(start.z - center.z) > halfDepth + reach + Math.abs(movement.z)
  )
    return null;

  const solid: Shape = obstacle.radius
    ? new rapier.Cylinder(16, obstacle.radius)
    : new rapier.Cuboid(obstacle.halfWidth, 16, halfDepth);
  const board = new rapier.Cuboid(halfWidth, 0.12, halfLength);
  const position = plane(start);
  const rotation = {
    x: 0,
    y: Math.sin(angle / 2),
    z: 0,
    w: Math.cos(angle / 2),
  };
  const contact = solid.contactShape(
    center,
    fixedRotation,
    board,
    position,
    rotation,
    contactSkin + 0.0005,
  );
  if (contact) {
    const normal = contact.normal1;
    if (contact.distance < -0.00001) {
      return { time: 0, normal, depth: -contact.distance };
    }
    const closing = -normal.x * movement.x - normal.z * movement.z;
    // Keep near-touching board shapes stable through repeated push inputs.
    if (closing > 1e-8 && contact.distance - closing <= contactSkin) {
      return {
        time: Math.max(0, (contact.distance - contactSkin) / closing),
        normal,
        depth: 0,
      };
    }
  }
  if (Math.abs(movement.x) + Math.abs(movement.z) < 1e-8) return null;
  const hit = solid.castShape(
    center,
    fixedRotation,
    still,
    board,
    position,
    rotation,
    plane(movement),
    contactSkin,
    1,
    false,
  );
  if (!hit || hit.normal1.x * movement.x + hit.normal1.z * movement.z >= -1e-8)
    return null;
  return { time: hit.time_of_impact, normal: hit.normal1, depth: 0 };
}

// Geometry can be registered before the lazy Rapier module finishes loading.
export function makeRailBeam(
  axis: RailBeam["axis"],
  min: number,
  max: number,
  minTop: number,
  maxTop: number,
  radius: number,
  height?: number,
): RailBeam {
  return { axis, min, max, minTop, maxTop, radius, height };
}

function createBeamShape(beam: RailBeam, rapier: Rapier): BeamShape {
  const { axis, min, max, minTop, maxTop, radius, height } = beam;
  if (height !== undefined && minTop === maxTop) {
    const halfLength = (max - min) / 2;
    const middle = (min + max) / 2;
    return {
      shape: new rapier.Cuboid(
        axis === "x" ? halfLength : radius, height / 2,
        axis === "x" ? radius : halfLength,
      ),
      center: {
        x: axis === "x" ? middle : 0,
        y: minTop - height / 2,
        z: axis === "x" ? 0 : middle,
      },
    };
  }

  // The stair rail uses vertical circular sections even on the incline.
  const vertices: number[] = [];
  const sides = height === undefined ? 16 : 4;
  for (const [along, top] of [[min, minTop], [max, maxTop]]) {
    for (let i = 0; i < sides; i++) {
      const angle = (2 * Math.PI * i) / sides;
      const across = height === undefined
        ? radius * Math.cos(angle)
        : i % 2 === 0 ? -radius : radius;
      const y = height === undefined
        ? top + radius * (Math.sin(angle) - 1)
        : i < 2 ? top - height : top;
      vertices.push(axis === "x" ? along : across, y, axis === "x" ? across : along);
    }
  }
  return { shape: new rapier.ConvexPolyhedron(new Float32Array(vertices)), center: still };
}

let boardSolid: Shape;
function createBoardShape(rapier: Rapier): Shape {
  const shapes: Shape[] = [];
  const positions: Vector[] = [];
  const rotations: Rotation[] = [];
  const add = (shape: Shape, position = still, rotation = fixedRotation) => {
    shapes.push(shape);
    positions.push(position);
    rotations.push(rotation);
  };
  const { halfWidth, halfLength } = BOARD_FOOTPRINT;
  const { thickness, wheelRadius, wheelHalfWidth, wheelX, axleZ, hangerRadius } = SKATEBOARD;
  // Separate the two kicks from the waist so the board is thin on both sides
  // of the deck. A single hull fills the space between the concave tips.
  for (const stations of [
    [-halfLength, -0.57, -0.52, -0.44, -0.356],
    [-0.356, 0.34],
    [0.34, 0.423, 0.52, 0.57, halfLength],
  ]) {
    const vertices: number[] = [];
    for (const z of stations) {
      const shoulder = z >= 0 ? 0.423 : 0.441;
      const round = Math.max(0, (Math.abs(z) - shoulder) / (halfLength - shoulder));
      const taper = z >= 0 ? 0.02 : 0.045;
      const width = halfWidth * (1 - taper * (z / halfLength) ** 2) *
        Math.sqrt(Math.max(0, 1 - round ** 2));
      const y = deckKickHeight(z);
      const rise = Math.max(0, Math.min(1, (Math.abs(z) - 0.395) / (halfLength - 0.395)));
      const edgeRise = 0.0105 * (1 - rise * rise * (3 - 2 * rise));
      for (const thicknessOffset of [-thickness / 2, thickness / 2]) {
        vertices.push(
          0, y + thicknessOffset, z,
          -width, y + edgeRise + thicknessOffset, z,
          width, y + edgeRise + thicknessOffset, z,
        );
      }
    }
    add(new rapier.ConvexPolyhedron(new Float32Array(vertices)));
  }

  // Wheels and hangers extend along the local X axis.
  const alongX = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
  const wheelShoulder = Math.min(0.013, wheelHalfWidth * 0.7);
  const wheel = new rapier.RoundCylinder(
    wheelHalfWidth - wheelShoulder, wheelRadius - wheelShoulder, wheelShoulder,
  );
  const hanger = new rapier.Cylinder(0.108, hangerRadius);
  for (const z of [-axleZ, axleZ]) {
    const y = wheelRadius - BOARD_PIVOT;
    add(hanger, { x: 0, y, z }, alongX);
    for (const x of [-wheelX, wheelX]) add(wheel, { x, y, z }, alongX);
  }
  return new rapier.Compound(shapes, positions, rotations);
}

function boardRotation(heading: number, pitch: number, roll: number): Rotation {
  const sx = Math.sin(pitch / 2), cx = Math.cos(pitch / 2);
  const sy = Math.sin(heading / 2), cy = Math.cos(heading / 2);
  const sz = Math.sin(roll / 2), cz = Math.cos(roll / 2);
  // Same YXZ order with which the board root is rendered.
  return {
    x: cy * sx * cz + sy * cx * sz,
    y: sy * cx * cz - cy * sx * sz,
    z: cy * cx * sz - sy * sx * cz,
    w: cy * cx * cz + sy * sx * sz,
  };
}

const deckMaxY = deckKickHeight(BOARD_FOOTPRINT.halfLength) + SKATEBOARD.thickness / 2;
const boardReach = Math.hypot(
  BOARD_FOOTPRINT.halfLength,
  BOARD_PIVOT + Math.hypot(BOARD_FOOTPRINT.halfWidth, BOARD_PIVOT),
);
const dot = (a: Vector, b: Vector) => a.x * b.x + a.y * b.y + a.z * b.z;

/** The sweep and its resulting normal use the same prop-local coordinate frame. */
export function sweepRailBeam(
  beam: RailBeam,
  start: Vector,
  end: Vector,
  { heading, pitch, roll, flipAngle }: BoardPose,
): BeamHit | null {
  if (!rapier) return fallbackBeam(beam, start, end, { heading, pitch, roll, flipAngle });
  const shortAxis = beam.axis === "x" ? "z" : "x";
  const reach = boardReach + contactSkin;
  if (
    Math.min(start[beam.axis], end[beam.axis]) > beam.max + reach ||
    Math.max(start[beam.axis], end[beam.axis]) < beam.min - reach ||
    Math.min(start[shortAxis], end[shortAxis]) > beam.radius + reach ||
    Math.max(start[shortAxis], end[shortAxis]) < -beam.radius - reach
  ) return null;

  const boardRoll = roll + flipAngle;
  const cosPitch = Math.cos(pitch);
  const pivotY = BOARD_PIVOT * Math.cos(roll);
  const pivotPlaneX = -BOARD_PIVOT * Math.sin(roll);
  const pivotPlaneZ = pivotY * Math.sin(pitch);
  const sinHeading = Math.sin(heading), cosHeading = Math.cos(heading);
  const center = {
    x: start.x + cosHeading * pivotPlaneX + sinHeading * pivotPlaneZ,
    y: start.y + pivotY * cosPitch,
    z: start.z - sinHeading * pivotPlaneX + cosHeading * pivotPlaneZ,
  };
  const vertical = cosPitch * Math.cos(boardRoll);
  const deckSpan =
    BOARD_FOOTPRINT.halfWidth * Math.abs(cosPitch * Math.sin(boardRoll)) +
    BOARD_FOOTPRINT.halfLength * Math.abs(Math.sin(pitch));
  const bottom = Math.min(-BOARD_PIVOT * vertical, deckMaxY * vertical) - deckSpan;
  const top = Math.max(-BOARD_PIVOT * vertical, deckMaxY * vertical) + deckSpan;
  const movement = { x: end.x - start.x, y: end.y - start.y, z: end.z - start.z };
  if (
    center.y + top + Math.max(0, movement.y) <
      Math.min(beam.minTop, beam.maxTop) - (beam.height ?? 2 * beam.radius) - contactSkin ||
    center.y + bottom + Math.min(0, movement.y) >
      Math.max(beam.minTop, beam.maxTop) + contactSkin
  ) return null;

  const solid = (beam.solid ??= createBeamShape(beam, rapier));
  const board = (boardSolid ??= createBoardShape(rapier));
  const rotation = boardRotation(heading, pitch, boardRoll);
  const contact = solid.shape.contactShape(
    solid.center, fixedRotation, board, center, rotation, contactSkin + 0.0005,
  );
  if (contact) {
    const normal = contact.normal1;
    if (contact.distance < -0.00001)
      return { time: 0, normal, depth: -contact.distance, point: contact.point1 };
    const closing = -dot(normal, movement);
    if (closing > 1e-8 && contact.distance - closing <= contactSkin)
      return {
        time: Math.max(0, (contact.distance - contactSkin) / closing),
        normal, depth: 0, point: contact.point1,
      };
  }
  if (Math.abs(movement.x) + Math.abs(movement.y) + Math.abs(movement.z) < 1e-8)
    return null;
  const hit = solid.shape.castShape(
    solid.center, fixedRotation, still, board, center, rotation, movement,
    contactSkin, 1, false,
  );
  if (!hit || dot(hit.normal1, movement) >= -1e-8) return null;
  return {
    time: hit.time_of_impact,
    normal: hit.normal1,
    depth: 0,
    point: {
      x: solid.center.x + hit.witness1.x,
      y: solid.center.y + hit.witness1.y,
      z: solid.center.z + hit.witness1.z,
    },
  };
}
