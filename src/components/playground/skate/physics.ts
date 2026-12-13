import {
  BOARD_CONTACT,
  BOARD_FOOTPRINT,
  BOARD_PIVOT,
  SKATEBOARD,
  PARK_CURB_WIDTH,
  DIMENSIONS,
  deckHalfWidth,
  deckKickHeight,
  ROUND_RAIL_RADIUS,
  ROUND_RAIL_POST_RADIUS,
  RAIL_POST_SPACING,
  FLAT_BAR_TUBE_HEIGHT,
  FLAT_BAR_TUBE_DEPTH,
  FLAT_BAR_POST_HALF,
  STAIR_RAIL_RADIUS,
  STAIR_RAIL_POST_RADIUS,
  STAIR_RAIL_POSTS,
  PARK_SIZE,
  BANK_TOP_START,
  BANK_TOP_END,
  bankHeight,
  bankGradient,
  STAIR_HEIGHT,
  STAIR_STEPS,
  STAIR_START,
  STAIR_TOP,
  STAIR_RUN,
  RUNUP_END as STAIR_RUNUP_END,
  ACCESS_END as STAIR_ACCESS_END,
  STAIR_RAIL_MIN,
  STAIR_RAIL_MAX,
  stairHeight,
  stairGradient,
  stairRailHeight,
  toLocal,
  toWorld,
} from "./types";
import type { ParkProp } from "./types";
import { makeRailBeam, sweepRailBeam, sweepProp, type RailBeam, type ContactHit } from "./contacts";

export type SimulationInput = {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
};
export type Trick = "ollie" | "kickflip" | "heelflip";
type SlideLabel = "BOARDSLIDE" | "NOSESLIDE";
type SkateSide = "FS" | "BS";
export type GrindState = {
  propId: string;
  label: "50–50" | SlideLabel;
  side: SkateSide | null;
  axis: "x" | "z";
  position: number;
  cross: number;
  targetCross: number;
  crossVelocity: number;
  min: number;
  max: number;
  direction: 1 | -1;
  speed: number;
  travelHeading: number;
  boardAngle: number;
  contactX: number;
  contactY: number;
  contactZ: number;
  edgeHeight?: number;
  supportPitch: number;
  exitHeading: number;
  entrySteer: number;
  pitchOffset: number;
  rollOffset: number;
  slope: number;
};
export type SkateState = {
  x: number;
  z: number;
  y: number;
  heading: number;
  travelHeading: number;
  speed: number;
  vy: number;
  grounded: boolean;
  pitch: number;
  roll: number;
  flipAngle: number;
  trickName: string;
  trickTime: number;
  popCount: number;
  carve: number;
  landingCount: number;
  impactSpeed: number;
  grind: GrindState | null;
  distance: number;
};
export type Surface = {
  height: number;
  gradientX: number;
  gradientZ: number;
  propId: string | null;
};
type RailPath = { axis: "x" | "z"; cross: number; min: number; max: number; edgeHeight?: number };
type DeckSlide = { label: SlideLabel; z: number; y: number; pitch: number };
type RotationTrack = {
  from: number;
  to: number;
  start: number;
  duration: number;
};
type TailPop = {
  started: number;
  trick: Trick;
  direction: number;
  pitch: number;
  roll: number;
  offsetX: number;
  offsetZ: number;
};
const GRAVITY = 15,
  OLLIE_SPEED = 6.2,
  MAX_SPEED = 6.6,
  PUSH_ACCELERATION = 5.8,
  STEP_HEIGHT = 0.13;
const SUBSTEP = 1 / 120,
  TAU = Math.PI * 2,
  RAIL_CATCH_REACH = 0.19,
  GRIND_ALIGN_RATE = 24,
  RAIL_ALIGNMENT = Math.cos(Math.PI / 6),
  FLAT_RAIL_ALIGNMENT = Math.cos(Math.PI / 5),
  LEDGE_ALIGNMENT = Math.cos(Math.PI / 5.5);
const POP_WINDUP = 0.064;
const POP_BUFFER = 0.10;
export const MAX_TRUCK_ANGLE = 0.17;
const MAX_LATERAL_ACCELERATION = 10.5;
const AIR_TURN_SPEED = 7.8;
const TABLE_TOP_HALF_DEPTH = 0.475,
  TABLE_BENCH_INNER = 0.66,
  TABLE_BENCH_HEIGHT = 0.55;
const { axleZ: TRUCK_Z, wheelX: WHEEL_X } = SKATEBOARD;
const EPSILON = 1e-8;
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));
const smooth = (value: number) => {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
};
const approach = (value: number, target: number, rate: number, dt: number) =>
  target + (value - target) * Math.exp(-rate * dt);
const wrapAngle = (value: number) =>
  Math.atan2(Math.sin(value), Math.cos(value));
const isStairs = (prop: ParkProp) =>
  prop.kind === "stairs" || prop.kind === "stairrail";
const isLedge = (prop: ParkProp) =>
  prop.kind === "ledge" || prop.kind === "manualpad";
const deckClearance = (z: number) => BOARD_CONTACT.deck + deckKickHeight(z);
const grindName = ({ label, side }: GrindState) =>
  side ? `${side} ${label}` : label;
const FLOOR: Surface = { height: 0, gradientX: 0, gradientZ: 0, propId: null };
const DECK_CONTACTS = [-1, -0.84, -0.67, -0.42, 0, 0.42, 0.67, 0.84, 1].flatMap(fraction => {
  const z = fraction * BOARD_FOOTPRINT.halfLength;
  const width = deckHalfWidth(z);
  return [-width, 0, width].map(x => ({ x, y: deckClearance(z), z }));
});
function localHeight(prop: ParkProp, z: number) {
  if (isStairs(prop)) return stairHeight(z);
  const size = DIMENSIONS[prop.kind];
  if (prop.kind === "ramp")
    return clamp(z / size.depth + 0.5, 0, 1) * size.height;
  if (prop.kind === "bank") return bankHeight(z);
  if (prop.kind === "table")
    return Math.abs(z) <= TABLE_TOP_HALF_DEPTH + EPSILON
      ? size.height
      : Math.abs(z) >= TABLE_BENCH_INNER - EPSILON
        ? TABLE_BENCH_HEIGHT
        : 0;
  return size.height;
}

export function sampleSurface(
  prop: ParkProp,
  x: number,
  z: number,
): Surface | null {
  if (prop.kind === "rail" || prop.kind === "flatbar") return null;
  const local = toLocal(prop, x, z),
    size = DIMENSIONS[prop.kind];
  if (
    Math.abs(local.x) > size.width / 2 + EPSILON ||
    Math.abs(local.z) > size.depth / 2 + EPSILON
  )
    return null;
  if (
    prop.kind === "bin" &&
    Math.hypot(local.x, local.z) > size.width / 2 + EPSILON
  )
    return null;
  if (
    prop.kind === "table" &&
    Math.abs(local.z) > TABLE_TOP_HALF_DEPTH + EPSILON &&
    Math.abs(local.z) < TABLE_BENCH_INNER - EPSILON
  )
    return null;
  const gradient = isStairs(prop)
    ? stairGradient(local.z)
    : prop.kind === "ramp"
      ? size.height / size.depth
      : prop.kind === "bank"
        ? bankGradient(local.z)
        : 0;
  return {
    height: localHeight(prop, local.z),
    gradientX: gradient * Math.sin(prop.rotation),
    gradientZ: gradient * Math.cos(prop.rotation),
    propId: prop.id,
  };
}

function pathsFor(prop: ParkProp): RailPath[] {
  const size = DIMENSIONS[prop.kind];
  if (prop.kind === "rail" || prop.kind === "flatbar")
    return [
      {
        axis: "x",
        cross: 0,
        min: -size.width / 2 + 0.04,
        max: size.width / 2 - 0.04,
      },
    ];
  if (prop.kind === "table")
    return [-1, 1].flatMap((side) => [
      { axis: "x", cross: side * TABLE_TOP_HALF_DEPTH, min: -size.width / 2, max: size.width / 2, edgeHeight: size.height },
      { axis: "x", cross: side * size.depth / 2, min: -size.width / 2, max: size.width / 2, edgeHeight: TABLE_BENCH_HEIGHT },
    ]);
  if (isLedge(prop))
    return [-1, 1].map((side) => ({
      axis: "x",
      cross: (side * size.depth) / 2,
      min: -size.width / 2 + 0.04,
      max: size.width / 2 - 0.04,
      edgeHeight: size.height,
    }));
  if (prop.kind === "stairrail")
    return [{ axis: "z", cross: 0, min: STAIR_RAIL_MIN, max: STAIR_RAIL_MAX }];
  return [];
}

function rotatedContact(
  heading: number,
  pitch: number,
  roll: number,
  y: number,
  z: number,
  x = 0,
) {
  const x1 = Math.cos(roll) * x - Math.sin(roll) * y,
    y1 = Math.sin(roll) * x + Math.cos(roll) * y;
  const y2 = Math.cos(pitch) * y1 - Math.sin(pitch) * z;
  const z2 = Math.sin(pitch) * y1 + Math.cos(pitch) * z;
  return {
    x: Math.cos(heading) * x1 + Math.sin(heading) * z2,
    y: y2,
    z: -Math.sin(heading) * x1 + Math.cos(heading) * z2,
  };
}

type Motion = { x: number; z: number };
type Position = Motion & { y: number };
type SweepHit = ContactHit & { curb?: boolean };
type WallPart = {
  minZ: number;
  maxZ: number;
  height: number;
  bank?: "front" | "rear";
  radius?: number;
};

function wallParts(prop: ParkProp): WallPart[] {
  const { width, depth, height } = DIMENSIONS[prop.kind];
  switch (prop.kind) {
    case "rail":
    case "flatbar":
    case "table":
      return [];
    case "bin":
      return [{ minZ: -depth / 2, maxZ: depth / 2, height, radius: width / 2 }];
    case "bank":
      return [
        { minZ: -depth / 2, maxZ: BANK_TOP_START, height, bank: "front" },
        { minZ: BANK_TOP_START, maxZ: BANK_TOP_END, height },
        { minZ: BANK_TOP_END, maxZ: depth / 2, height, bank: "rear" },
      ];
    case "stairs":
    case "stairrail":
      return [
        ...Array.from({ length: STAIR_STEPS }, (_, i) => ({
          minZ: STAIR_START + (i * STAIR_RUN) / STAIR_STEPS,
          maxZ: STAIR_START + ((i + 1) * STAIR_RUN) / STAIR_STEPS,
          height: ((i + 1) * STAIR_HEIGHT) / STAIR_STEPS,
        })),
        { minZ: STAIR_TOP, maxZ: STAIR_RUNUP_END, height: STAIR_HEIGHT },
        {
          minZ: STAIR_RUNUP_END,
          maxZ: STAIR_ACCESS_END,
          height: STAIR_HEIGHT,
          bank: "rear",
        },
      ];
    default:
      return [
        {
          minZ: -depth / 2,
          maxZ: depth / 2,
          height,
          bank: prop.kind === "ramp" ? "front" : undefined,
        },
      ];
  }
}

function railSolids(prop: ParkProp): RailBeam[] {
  const block = (
    axis: RailPath["axis"], at: number, halfLength: number, halfWidth: number,
    bottom: number, top: number,
  ) => makeRailBeam(axis, at - halfLength, at + halfLength, top, top, halfWidth, top - bottom);
  const { width, depth, height } = DIMENSIONS[prop.kind];
  if (prop.kind === "table") {
    const benchHalfDepth = (depth / 2 - TABLE_BENCH_INNER) / 2;
    const benchCenter = TABLE_BENCH_INNER + benchHalfDepth;
    // Keep the top and seats at their actual heights, with open space below.
    return [
      makeRailBeam("x", -width / 2, width / 2, height, height, TABLE_TOP_HALF_DEPTH, 0.095),
      ...[-1, 1].map((side) => makeRailBeam(
        "x", -width / 2, width / 2, TABLE_BENCH_HEIGHT, TABLE_BENCH_HEIGHT,
        benchHalfDepth, 0.085, side * benchCenter,
      )),
      ...[-1.04, 1.04].flatMap((x) => [
        makeRailBeam("z", -1.04, 1.04, 0.075, 0.075, 0.0425, 0.075, x),
        makeRailBeam("z", -1.04, 1.04, 0.5, 0.5, 0.0425, 0.07, x),
        makeRailBeam("z", -0.41, 0.41, 0.95, 0.95, 0.0425, 0.07, x),
        ...[-0.88, -0.35, 0.35, 0.88].map((z) => {
          const top = Math.abs(z) < 0.5 ? 0.915 : 0.475;
          return makeRailBeam("z", z - 0.0425, z + 0.0425, top, top, 0.0425, top - 0.055, x);
        }),
      ]),
      makeRailBeam("x", -1.08, 1.08, 0.3175, 0.3175, 0.0375, 0.075),
    ];
  }
  if (prop.kind === "rail" || prop.kind === "flatbar") {
    const round = prop.kind === "rail";
    const supportTop = height - (round ? ROUND_RAIL_RADIUS : FLAT_BAR_TUBE_HEIGHT);
    const post = round ? ROUND_RAIL_POST_RADIUS : FLAT_BAR_POST_HALF;
    return [
      makeRailBeam(
        "x", -width / 2, width / 2, height, height,
        round ? ROUND_RAIL_RADIUS : FLAT_BAR_TUBE_DEPTH / 2,
        round ? undefined : FLAT_BAR_TUBE_HEIGHT,
      ),
      ...[-1, 1].flatMap((side) => {
        const center = side * width * RAIL_POST_SPACING;
        return [
          block("x", center, post, post, 0.025, supportTop),
          block("x", center, round ? 0.135 : 0.105, depth / 2, 0, 0.025),
        ];
      }),
    ];
  }
  if (prop.kind === "stairrail") {
    return [
      ...[[STAIR_RAIL_MIN, STAIR_TOP], [STAIR_TOP, STAIR_RAIL_MAX]].map(([min, max]) =>
        makeRailBeam("z", min, max, stairRailHeight(min), stairRailHeight(max), STAIR_RAIL_RADIUS),
      ),
      ...STAIR_RAIL_POSTS.flatMap((at) => {
        const height = stairHeight(at);
        return [
          block("z", at, STAIR_RAIL_POST_RADIUS, STAIR_RAIL_POST_RADIUS,
            height, stairRailHeight(at) - STAIR_RAIL_RADIUS),
          block("z", at, 0.09, 0.09, height, height + 0.024),
        ];
      }),
    ];
  }
  return [];
}

function rotationAt(track: RotationTrack, time: number) {
  const t = clamp((time - track.start) / track.duration, 0, 1);
  // The flick builds angular speed early and the catch brings it back to rest.
  const phase = t + 0.22 * t * (1 - t);
  const fraction = phase ** 3 * (phase * (6 * phase - 15) + 10);
  return { value: track.from + (track.to - track.from) * fraction, done: t >= 1 };
}

function initialState(): SkateState {
  return {
    x: -5,
    z: 0.3,
    y: 0,
    heading: Math.PI / 2,
    travelHeading: Math.PI / 2,
    speed: 0,
    vy: 0,
    grounded: true,
    pitch: 0,
    roll: 0,
    flipAngle: 0,
    trickName: "",
    trickTime: 0,
    popCount: 0,
    carve: 0,
    landingCount: 0,
    impactSpeed: 0,
    grind: null,
    distance: 0,
  };
}

export class SkateSimulation {
  readonly state: SkateState = initialState();
  private props: ParkProp[] = [];
  private inclines: { prop: ParkProp; radius: number }[] = [];
  private walls: { prop: ParkProp; parts: WallPart[]; radius: number }[] = [];
  private rails: { prop: ParkProp; solids: RailBeam[]; supportCount: number; reach: number }[] = [];
  private slidePaths: { prop: ParkProp; path: RailPath }[] = [];
  private ledgeExit: { propId: string; until: number } | null = null;
  private pressedAgainstWall = false;
  private slideHeading: number | null = null;
  private railSlip: (Motion & { until: number; lean: number }) | null = null;
  private time = 0;
  private grindCooldown = 0;
  private flightActive = false;
  private flightX = 0;
  private flightZ = 0;
  private takeoffSupport: string | null = null;
  private flip: RotationTrack | null = null;
  private catching = false;
  private flippedThisJump = false;
  private launchPose:
    | { time: number; pitch: number; roll: number; x: number; z: number; heading: number }
    | null = null;
  private lastPopAt = -Infinity;
  private pendingPop: TailPop | null = null;
  private bufferedUntil = -Infinity;
  private airTrick: Trick | null = null;
  private airTurn = 0;
  private yawSpeed = 0;
  private yaw: RotationTrack | null = null;
  private controlsReversed = false;

  constructor(props: ParkProp[]) {
    this.setProps(props);
  }

  setProps(props: ParkProp[]) {
    this.props = props
      .filter(
        (prop) =>
          prop.kind in DIMENSIONS &&
          Number.isFinite(prop.x) &&
          Number.isFinite(prop.z) &&
          Number.isFinite(prop.rotation),
      )
      .map((prop) => ({ ...prop }));
    this.walls = this.props.flatMap((prop) => {
      const parts = wallParts(prop);
      const { width, depth } = DIMENSIONS[prop.kind];
      return parts.length
        ? [{ prop, parts, radius: Math.hypot(width, depth) / 2 }]
        : [];
    });
    this.inclines = this.walls.filter(({ prop }) =>
      prop.kind === "ramp" || prop.kind === "bank" || isStairs(prop),
    );
    this.slidePaths = this.props.flatMap((prop) =>
      pathsFor(prop).map((path) => ({ prop, path })),
    );
    this.rails = this.props.flatMap((prop) => {
      const solids = railSolids(prop);
      const supportCount = prop.kind === "table" ? 3 : prop.kind === "stairrail" ? 2 : 1;
      const { width, depth } = DIMENSIONS[prop.kind];
      const reach = Math.hypot(width, depth) / 2 + 0.85;
      return solids.length ? [{ prop, solids, supportCount, reach }] : [];
    });
    if (!this.props.some((prop) => prop.id === this.takeoffSupport))
      this.takeoffSupport = null;
    if (
      this.state.grind &&
      !this.props.some((prop) => prop.id === this.state.grind?.propId)
    )
      this.leaveGrind();
    if (
      this.state.grounded &&
      this.state.y >
        this.surfaceAt(this.state.x, this.state.z, this.state.y + STEP_HEIGHT).height + STEP_HEIGHT
    ) {
      this.state.grounded = false;
      this.state.vy = 0;
    }
  }

  reset(spawn?: { x: number; z: number; heading: number }) {
    Object.assign(this.state, initialState());
    this.time = 0;
    this.bufferedUntil = -Infinity;
    this.grindCooldown = 0;
    this.pressedAgainstWall = false;
    this.slideHeading = null;
    this.railSlip = null;
    this.flightActive = false;
    this.takeoffSupport = null;
    this.ledgeExit = null;
    this.flip = null;
    this.catching = false;
    this.flippedThisJump = false;
    this.lastPopAt = -Infinity;
    this.launchPose = null;
    this.pendingPop = null;
    this.airTrick = null;
    this.airTurn = 0;
    this.yawSpeed = 0;
    this.yaw = null;
    this.controlsReversed = false;
    if (
      spawn &&
      Number.isFinite(spawn.x) &&
      Number.isFinite(spawn.z) &&
      Number.isFinite(spawn.heading)
    ) {
      this.state.x = spawn.x;
      this.state.z = spawn.z;
      this.state.heading = wrapAngle(spawn.heading);
      this.state.travelHeading = this.state.heading;
    }
  }

  jump(trick: Trick = "ollie") {
    const state = this.state;
    if (this.catching) return;
    if (this.pendingPop) {
      if (this.pendingPop.trick === "ollie") this.pendingPop.trick = trick;
      return;
    }
    if (state.grind) {
      const takeoffSpeed = OLLIE_SPEED + state.vy;
      this.leaveGrind();
      this.takeOff(trick, takeoffSpeed);
    } else if (state.grounded) {
      this.ensureFlight();
      this.pendingPop = {
        started: this.time,
        trick,
        direction: Math.sign(state.speed) || (this.controlsReversed ? -1 : 1),
        pitch: state.pitch,
        roll: state.roll,
        offsetX: 0,
        offsetZ: 0,
      };
    } else if (trick === "ollie" && state.vy < 0) {
      // A slightly early second tap can only pop after a real wheel contact.
      this.bufferedUntil = this.time + POP_BUFFER;
    } else if (trick !== "ollie" && !this.flippedThisJump) {
      this.startFlip(trick);
    }
  }

  private startFlip(trick: Exclude<Trick, "ollie">) {
    const start = Math.max(this.time, this.lastPopAt + 0.104);
    const window = this.remainingFlight() - (start - this.time) - 0.075;
    if (window < 0.34 || this.time - (this.launchPose?.time ?? -Infinity) > 0.27)
      return;
    this.flippedThisJump = true;
    this.flip = {
      from: 0,
      to: (trick === "kickflip" ? -1 : 1) * TAU,
      start,
      duration: Math.min(window, trick === "kickflip" ? 0.39 : 0.43),
    };
    this.airTrick = trick;
    this.showAirTrick();
  }

  private takeOff(trick: Trick, vy: number) {
    this.beginFlightPose();
    this.lastPopAt = this.time;
    this.airTrick = "ollie";
    this.state.vy = vy;
    this.state.grounded = false;
    this.state.popCount++;
    if (trick !== "ollie") this.startFlip(trick);
    this.showAirTrick();
  }

  private showAirTrick() {
    if (!this.airTrick) return;
    const side = Math.abs(this.airTurn) > Math.PI * 0.90
      ? this.airTurn > 0 ? "FS" : "BS"
      : null;
    const trick = side && this.airTrick === "ollie"
      ? "180 OLLIE"
      : this.airTrick.toUpperCase();
    const name = side ? side + " " + trick : trick;
    if (this.state.trickName !== name) {
      this.state.trickName = name;
      this.state.trickTime = 1.2;
    }
  }

  private controlAirTurn(input: SimulationInput, dt: number) {
    if (!this.airTrick || !this.launchPose || this.catching || this.yaw ||
      this.time - this.launchPose.time < 0.04) return;
    const direction = Number(input.left) - Number(input.right);
    const room = Math.PI - direction * this.airTurn;
    const target = direction * Math.min(AIR_TURN_SPEED, Math.sqrt(56 * Math.max(0, room)));
    this.yawSpeed = approach(this.yawSpeed, target, direction ? 15 : 20, dt);
    const next = clamp(this.airTurn + this.yawSpeed * dt, -Math.PI, Math.PI);
    this.state.heading = wrapAngle(this.state.heading + next - this.airTurn);
    this.airTurn = next;
    if (Math.abs(next) === Math.PI && Math.sign(this.yawSpeed) === Math.sign(next))
      this.yawSpeed = 0;
    this.showAirTrick();
  }

  private advancePop(dt: number) {
    const pop = this.pendingPop;
    if (!pop) return;
    const state = this.state;
    const progress = (this.time - pop.started) / POP_WINDUP;
    const { wheelRadius: radius } = SKATEBOARD;
    const rearZ = -pop.direction * TRUCK_Z;
    const tailZ = -pop.direction * BOARD_FOOTPRINT.halfLength;
    const lever = Math.abs(tailZ - rearZ);
    const tailAboveAxle = deckClearance(tailZ) - radius;
    // Find the angle at which the tail underside reaches the wheel's support plane.
    const strike = Math.atan2(tailAboveAxle, lever) +
      Math.asin(radius / Math.hypot(tailAboveAxle, lever));
    const pitch = pop.pitch - pop.direction * strike * smooth(progress);
    const restingAxle = rotatedContact(state.heading, pop.pitch, pop.roll, radius, rearZ);
    const axle = rotatedContact(state.heading, pitch, pop.roll, radius, rearZ);
    const offsetX = restingAxle.x - axle.x;
    const offsetZ = restingAxle.z - axle.z;
    const x = state.x;
    const z = state.z;
    const previous = { x, y: state.y, z };
    const support = this.surfaceAt(
      x + restingAxle.x - pop.offsetX,
      z + restingAxle.z - pop.offsetZ,
      previous.y + STEP_HEIGHT,
    );
    state.y = support.height;
    this.moveBoard(
      this.flightX * dt + offsetX - pop.offsetX,
      this.flightZ * dt + offsetZ - pop.offsetZ,
      dt,
      support,
      support.gradientX || support.gradientZ ? support.propId ?? undefined : undefined,
    );
    if (this.pressedAgainstWall) {
      this.flightActive = false;
      this.ensureFlight();
    }
    pop.offsetX = offsetX;
    pop.offsetZ = offsetZ;
    state.distance += Math.hypot(state.x - x, state.z - z);
    const rear = this.surfaceAt(state.x + axle.x, state.z + axle.z, previous.y + STEP_HEIGHT);
    const normal = Math.hypot(1, rear.gradientX, rear.gradientZ);
    state.y = Math.max(0, rear.height + radius * normal - axle.y);
    state.pitch = pitch;
    if (this.resolveRailHit(previous)) {
      this.pendingPop = null;
      state.grounded = false;
      this.flightActive = false;
      this.ensureFlight();
      this.beginFlightPose();
      return;
    }
    if (progress < 1) return;

    this.pendingPop = null;
    const planeX = rear.gradientX * axle.x;
    const planeZ = rear.gradientZ * axle.z;
    const lift = Math.max(0, state.y - (rear.height - planeX - planeZ));
    // Some lift already came from the rear-wheel pivot. Keep the same jump energy.
    const popSpeed = Math.sqrt(Math.max(0, OLLIE_SPEED ** 2 - 2 * GRAVITY * lift));
    if (rear.gradientX || rear.gradientZ) this.takeoffSupport = rear.propId;
    this.takeOff(pop.trick, popSpeed + this.surfaceVerticalSpeed(rear));
  }

  step(dt: number, input: SimulationInput) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    let remaining = Math.min(dt, 0.25);
    while (remaining > 1e-8) {
      const delta = Math.min(remaining, SUBSTEP);
      this.substep(delta, input);
      remaining -= delta;
    }
  }

  surfaceAt(x: number, z: number, tableCeiling = Infinity) {
    let surface = FLOOR;
    for (const prop of this.props) {
      const candidate = sampleSurface(prop, x, z);
      if (candidate && candidate.height >= surface.height &&
          (prop.kind !== "table" || candidate.height <= tableCeiling)) surface = candidate;
    }
    return surface;
  }

  private rideIncline(surface: Surface) {
    const state = this.state;
    const reach = Math.hypot(BOARD_FOOTPRINT.halfWidth, BOARD_FOOTPRINT.halfLength);
    for (const { prop, radius } of this.inclines) {
      if (surface.propId !== null && surface.propId !== prop.id) continue;
      const { width, depth, height } = DIMENSIONS[prop.kind];
      if (Math.abs(state.x - prop.x) > radius + reach ||
          Math.abs(state.z - prop.z) > radius + reach) continue;
      const local = toLocal(prop, state.x, state.z);
      if (Math.abs(local.x) > width / 2 + EPSILON) continue;
      const ownsSurface = surface.propId === prop.id;
      if (isStairs(prop)) {
        // Only the continuous rear bank and its run-up are rideable inclines.
        if (ownsSurface
          ? local.z < STAIR_RUNUP_END - reach
          : local.z < STAIR_ACCESS_END || local.z > STAIR_ACCESS_END + reach) continue;
      } else if (ownsSurface) {
        if (Math.abs(local.z) > depth / 2 + EPSILON) continue;
      } else {
        // Anticipate a low toe with the leading wheels, never the vertical lip.
        const toeDistance = prop.kind === "bank" ? Math.abs(local.z) - depth / 2 : -local.z - depth / 2;
        if (toeDistance < -EPSILON || toeDistance > reach) continue;
      }

      const heightAt = (z: number) => prop.kind === "ramp"
        ? Math.max(0, (z / depth + 0.5) * height)
        : localHeight(prop, z);
      const angle = state.heading - prop.rotation;
      const across = Math.sin(angle) * WHEEL_X;
      const along = Math.cos(angle) * TRUCK_Z;
      const frontLeft = heightAt(local.z + along + across);
      const frontRight = heightAt(local.z + along - across);
      const rearLeft = heightAt(local.z - along + across);
      const rearRight = heightAt(local.z - along - across);
      const forwardGrade = (frontLeft + frontRight - rearLeft - rearRight) / (4 * TRUCK_Z);
      const rightGrade = (frontRight + rearRight - frontLeft - rearLeft) / (4 * WHEEL_X);
      const pitch = -Math.atan(forwardGrade);
      const roll = Math.atan(rightGrade * Math.cos(pitch));
      const forward = rotatedContact(angle, pitch, roll, 0, 1);
      const right = rotatedContact(angle, pitch, roll, 0, 0, 1);
      const up = rotatedContact(angle, pitch, roll, 1, 0);
      const supportAt = (x: number, y: number, z: number) =>
        heightAt(local.z + right.z * x + up.z * y + forward.z * z) -
        (right.y * x + up.y * y + forward.y * z);
      // The wheels set the pose first. At a grade break the deck can touch
      // before all four wheels settle, so include the kicks and shoulders.
      let support = 0;
      for (const x of [-WHEEL_X, WHEEL_X]) for (const z of [-TRUCK_Z, TRUCK_Z])
        support = Math.max(support, supportAt(x, 0, z));
      for (const { x, y, z } of DECK_CONTACTS)
        support = Math.max(support, supportAt(x, y, z));
      state.y = support;
      state.pitch = pitch;
      state.roll = roll;
      return true;
    }
    return false;
  }

  private ensureFlight() {
    if (this.flightActive) return;
    const heading =
      this.slideHeading ??
      this.state.heading + (this.state.speed < 0 ? Math.PI : 0);
    this.flightX = Math.sin(heading) * Math.abs(this.state.speed);
    this.flightZ = Math.cos(heading) * Math.abs(this.state.speed);
    this.slideHeading = null;
    this.flightActive = true;
    this.syncFlightSpeed();
  }

  private syncFlightSpeed() {
    const magnitude = Math.hypot(this.flightX, this.flightZ);
    if (magnitude > 0.001)
      this.state.travelHeading = Math.atan2(this.flightX, this.flightZ);
    this.state.speed =
      magnitude *
      (Math.cos(this.state.heading - this.state.travelHeading) < 0 ? -1 : 1);
  }

  private surfaceVerticalSpeed(surface: Surface) {
    const { speed, travelHeading } = this.state;
    return (
      Math.abs(speed) *
      (surface.gradientX * Math.sin(travelHeading) +
        surface.gradientZ * Math.cos(travelHeading))
    );
  }

  private beginFlightPose() {
    this.launchPose = {
      time: this.time,
      pitch: this.state.pitch,
      roll: this.state.roll,
      x: this.state.x,
      z: this.state.z,
      heading: this.state.heading,
    };
    this.flippedThisJump = false;
    this.lastPopAt = -Infinity;
    this.airTrick = null;
    this.airTurn = 0;
    this.yawSpeed = 0;
  }

  private remainingFlight() {
    return this.timeToHeight(Math.min(
      this.state.y,
      this.surfaceAt(this.state.x, this.state.z, this.state.y + STEP_HEIGHT).height,
    )) ?? 0;
  }

  private timeToHeight(height: number) {
    const { y, vy } = this.state;
    const energy = vy ** 2 + 2 * GRAVITY * (y - height);
    return energy < 0 ? null : Math.max(0, (vy + Math.sqrt(energy)) / GRAVITY);
  }

  private animateFlip() {
    if (!this.flip) return;
    const current = rotationAt(this.flip, this.time);
    this.state.flipAngle = current.done ? 0 : current.value;
    if (current.done) this.flip = null;
  }

  private animateYaw() {
    if (!this.yaw) return;
    const current = rotationAt(this.yaw, this.time);
    this.state.heading = wrapAngle(current.value);
    if (current.done) this.yaw = null;
  }

  private finishAirTurn(landing: boolean) {
    const turned = Math.abs(this.airTurn) > 0.02;
    if (landing && Math.cos(this.airTurn) < 0)
      this.controlsReversed = !this.controlsReversed;
    this.yaw = null;
    this.airTurn = 0;
    this.yawSpeed = 0;
    return turned;
  }

  private settleLanding(impactSpeed: number) {
    const state = this.state;
    if (this.flip) {
      const current = rotationAt(this.flip, this.time);
      if (!this.catching) {
        state.trickName = "";
        state.trickTime = 0;
        this.flightX *= 0.3;
        this.flightZ *= 0.3;
        const level = Math.round(current.value / TAU) * TAU;
        this.flip = {
          from: current.value,
          to: level,
          start: this.time,
          duration: Math.max(0.16, Math.abs(level - current.value) / 14),
        };
      }
      const cosine = Math.cos(state.flipAngle);
      const sideways = Math.abs(Math.sin(state.flipAngle));
      const wheels =
        (BOARD_PIVOT - SKATEBOARD.wheelRadius) * cosine +
        SKATEBOARD.wheelRadius * Math.abs(cosine) +
        (WHEEL_X + SKATEBOARD.wheelHalfWidth) * sideways;
      const deck =
        BOARD_FOOTPRINT.halfWidth * sideways +
        (SKATEBOARD.thickness / 2) * Math.abs(cosine) +
        0.1 * Math.max(0, -cosine);
      state.y += Math.max(0, Math.max(wheels, deck) - BOARD_PIVOT) + 0.012;
      state.grounded = false;
      state.vy = 0;
      this.catching = true;
      return;
    }
    state.impactSpeed = impactSpeed;
    state.landingCount++;
    if (this.finishAirTurn(true) && Math.abs(state.speed) > 0.1) {
      const alignment = Math.abs(Math.cos(state.heading - state.travelHeading));
      state.speed *= 0.38 + 0.62 * alignment;
      this.slideHeading = state.travelHeading;
    }
    this.catching = false;
    this.flightActive = false;
    this.launchPose = null;
    this.airTrick = null;
    this.railSlip = null;
    if (this.time <= this.bufferedUntil) this.jump();
    this.bufferedUntil = -Infinity;
  }

  private steer(input: SimulationInput, dt: number) {
    const state = this.state;
    const target = Number(input.left) - Number(input.right);
    const speed = Math.abs(state.speed);
    // Load the bushings progressively. Releasing or countersteering unloads
    // them faster, without discontinuities when changing direction.
    const rate = target * state.carve > 0 ? 13 : 22;
    state.carve += (target - state.carve) * -Math.expm1(-rate * dt);
    if (Math.abs(state.carve) < 0.0001) state.carve = 0;

    // Opposite front and rear truck angles give curvature 2*tan(a)/wheelbase.
    // Retain a slow kickturn at rest and pivot freely when pinned to a curb.
    const curvature = Math.tan(MAX_TRUCK_ANGLE * state.carve) / TRUCK_Z;
    const pivot = state.carve * (this.pressedAgainstWall ? 3.2 : Math.max(0, 1.28 - speed / 4));
    const yawLimit = MAX_LATERAL_ACCELERATION / Math.max(speed, 1);
    const yawRate = clamp(speed * curvature + pivot, -yawLimit, yawLimit);
    // Wheel scrub does work only under lateral load, never accelerates the deck.
    const load = Math.min(1, Math.abs(yawRate) * speed / MAX_LATERAL_ACCELERATION);
    state.speed *= Math.exp(-0.16 * load * load * dt);
    return yawRate * dt;
  }

  private substep(dt: number, input: SimulationInput) {
    const state = this.state;
    this.time += dt;
    this.grindCooldown = Math.max(0, this.grindCooldown - dt);
    state.trickTime = Math.max(0, state.trickTime - dt);
    if (!state.trickTime) state.trickName = "";
    this.animateFlip();
    this.animateYaw();
    if (!state.grounded || this.pendingPop || state.grind) state.carve *= Math.exp(-28 * dt);
    if (state.grind) {
      this.advanceGrind(dt, input);
      return;
    }
    if (this.pendingPop) {
      this.advancePop(dt);
      return;
    }
    const previousX = state.x,
      previousZ = state.z,
      previousY = state.y,
      oldSurface = this.surfaceAt(state.x, state.z, previousY + STEP_HEIGHT);
    if (state.grounded && state.y > oldSurface.height + STEP_HEIGHT) {
      state.grounded = false;
      state.vy = 0;
    }
    if (!state.grounded) this.ensureFlight();
    let dx: number, dz: number;
    if (state.grounded) {
      const steering = this.steer(input, dt);
      state.heading = wrapAngle(state.heading + steering);
      const driveDirection = this.controlsReversed ? -1 : 1;
      const driveSpeed = state.speed * driveDirection;
      if (input.forward && !input.backward)
        state.speed += driveDirection * (driveSpeed < 0 ? 12 : PUSH_ACCELERATION) * dt;
      else if (input.backward && !input.forward)
        state.speed -= driveDirection * (driveSpeed > 0.15 ? 13 : 5.5) * dt;
      else state.speed = approach(state.speed, 0, 0.75, dt);
      state.speed -=
        (oldSurface.gradientX * Math.sin(state.heading) +
          oldSurface.gradientZ * Math.cos(state.heading)) *
        GRAVITY *
        0.55 *
        dt;
      state.speed = clamp(state.speed, -MAX_SPEED, MAX_SPEED);
      if (Math.abs(state.speed) < 0.006) state.speed = 0;
      const intended = state.heading + (state.speed < 0 ? Math.PI : 0);
      if (this.slideHeading !== null) {
        const delta = wrapAngle(intended - this.slideHeading);
        this.slideHeading =
          !state.speed ||
          Math.abs(delta) > Math.PI / 2 ||
          Math.abs(delta) < 0.003
            ? null
            : wrapAngle(this.slideHeading + approach(0, delta, 9, dt));
      }
      state.travelHeading = state.speed
        ? wrapAngle(this.slideHeading ?? intended)
        : wrapAngle(state.travelHeading + steering);
      dx = Math.sin(state.travelHeading) * Math.abs(state.speed) * dt;
      dz = Math.cos(state.travelHeading) * Math.abs(state.speed) * dt;
    } else {
      this.controlAirTurn(input, dt);
      if (this.railSlip && this.time < this.railSlip.until) {
        const { x, z } = this.railSlip;
        const across = this.flightX * x + this.flightZ * z;
        const drift = Math.max(0, 0.85 - across) * Math.min(1, 5 * dt);
        this.flightX += x * drift;
        this.flightZ += z * drift;
      }
      const drag = Math.exp(-0.06 * dt);
      this.flightX *= drag;
      this.flightZ *= drag;
      this.syncFlightSpeed();
      dx = this.flightX * dt;
      dz = this.flightZ * dt;
    }
    const exitVy = state.grounded ? this.surfaceVerticalSpeed(oldSurface) : 0;
    this.moveBoard(dx, dz, dt, oldSurface);
    const tableCeiling = previousY + STEP_HEIGHT;
    let surface = this.surfaceAt(state.x, state.z, tableCeiling);
    const previous = { x: previousX, y: previousY, z: previousZ };
    if (state.grounded && surface.height >= state.y - STEP_HEIGHT) {
      state.y = surface.height;
      state.vy = 0;
      if (this.resolveRailHit(previous)) surface = this.surfaceAt(state.x, state.z, tableCeiling);
    } else {
      if (state.grounded) {
        state.grounded = false;
        state.vy = exitVy;
        this.takeoffSupport = exitVy > 0 ? oldSurface.propId : null;
        this.beginFlightPose();
        this.ensureFlight();
      }
      state.vy -= GRAVITY * dt;
      if (state.vy <= 0) this.takeoffSupport = null;
      state.y += state.vy * dt;
      this.prepareContact(dt);
      const attached = this.tryGrind(input, previousY);
      if (!attached && this.resolveRailHit(previous))
        surface = this.surfaceAt(state.x, state.z, tableCeiling);
      if (
        !attached &&
        state.vy <= 0 &&
        state.y <= surface.height + 0.0025 &&
        previousY >= surface.height - STEP_HEIGHT
      ) {
        const normalSpeed = (this.surfaceVerticalSpeed(surface) - state.vy) /
          Math.hypot(1, surface.gradientX, surface.gradientZ);
        state.y = surface.height;
        state.vy = 0;
        state.grounded = true;
        this.settleLanding(Math.max(0, normalSpeed));
      }
      if (!state.grind && state.y < 0) {
        const impact = Math.max(0, -state.vy);
        state.y = 0;
        state.vy = 0;
        state.grounded = true;
        this.settleLanding(impact);
      }
    }
    if (!state.grind && state.grounded && !this.rideIncline(surface)) {
      const forwardSlope =
        surface.gradientX * Math.sin(state.heading) +
        surface.gradientZ * Math.cos(state.heading);
      const rightSlope =
        surface.gradientX * Math.cos(state.heading) -
        surface.gradientZ * Math.sin(state.heading);
      state.pitch = approach(state.pitch, -Math.atan(forwardSlope), 18, dt);
      state.roll = approach(state.roll, Math.atan(rightSlope), 18, dt);
    }
    state.distance += Math.hypot(state.x - previousX, state.z - previousZ);
  }

  private resolveRailHit(previous: Position, ignore?: string) {
    const state = this.state;
    let first: {
      time: number; normal: Position; depth: number; point: Position;
      prop: ParkProp; solid: RailBeam; canTip: boolean;
    } | null = null;
    const current = { x: state.x, y: state.y, z: state.z };
    for (const { prop, solids, supportCount, reach } of this.rails) {
      if (prop.id === ignore ||
          Math.min(previous.x, current.x) > prop.x + reach ||
          Math.max(previous.x, current.x) < prop.x - reach ||
          Math.min(previous.z, current.z) > prop.z + reach ||
          Math.max(previous.z, current.z) < prop.z - reach) continue;
      const start = { ...toLocal(prop, previous.x, previous.z), y: previous.y };
      const end = { ...toLocal(prop, current.x, current.z), y: current.y };
      const pose = {
        heading: state.heading - prop.rotation,
        pitch: state.pitch,
        roll: state.roll,
        flipAngle: state.flipAngle,
      };
      for (let index = 0; index < solids.length; index++) {
        const solid = solids[index];
        const hit = sweepRailBeam(solid, start, end, pose);
        if (!hit || (first && hit.time >= first.time)) continue;
        const n = toWorld(prop, hit.normal.x, hit.normal.z);
        first = {
          ...hit,
          prop,
          solid,
          canTip: index < supportCount,
          normal: { x: n.x - prop.x, z: n.z - prop.z, y: hit.normal.y },
        };
      }
    }
    if (!first) return false;
    const { time, normal, depth } = first;
    const dx = current.x - previous.x;
    const dy = current.y - previous.y;
    const dz = current.z - previous.z;
    const closing = Math.min(0, dx * normal.x + dy * normal.y + dz * normal.z);
    const correction = depth + 0.0006 - closing * (1 - time);
    state.x += normal.x * correction;
    state.y += normal.y * correction;
    state.z += normal.z * correction;

    const vx = state.grounded
      ? Math.sin(state.travelHeading) * Math.abs(state.speed)
      : this.flightX;
    const vz = state.grounded
      ? Math.cos(state.travelHeading) * Math.abs(state.speed)
      : this.flightZ;
    const inward = Math.min(0, vx * normal.x + state.vy * normal.y + vz * normal.z);
    const nextX = vx - inward * normal.x;
    const nextZ = vz - inward * normal.z;
    if (state.grounded) {
      state.speed = Math.sign(state.speed) * Math.hypot(nextX, nextZ);
      this.pressedAgainstWall ||= Math.abs(normal.y) < 0.35 && inward < 0;
      if (Math.abs(state.speed) > 0.006)
        this.slideHeading = state.travelHeading = Math.atan2(nextX, nextZ);
    } else {
      if (!state.grind && first.canTip && state.vy < -0.7 && normal.y > 0.52)
        this.tipOffContact(first.prop, first.solid, first.point, vx, vz);
      this.flightX = nextX;
      this.flightZ = nextZ;
      state.vy -= inward * normal.y;
      this.syncFlightSpeed();
    }
    return true;
  }

  private tipOffContact(prop: ParkProp, solid: RailBeam, contact: Position, vx: number, vz: number) {
    const across = solid.axis === "x" ? "z" : "x";
    const local = toLocal(prop, this.state.x, this.state.z);
    const table = prop.kind === "table";
    if (table && Math.abs(local[across] - solid.cross) <= solid.radius) return;
    const side = local[across] - (table ? solid.cross : contact[across]);
    const lateral = toLocal(prop, prop.x + vx, prop.z + vz)[across];
    const sign = Math.sign(!table && Math.abs(lateral) > 0.25 ? lateral : side) || 1;
    const point = toWorld(prop, across === "x" ? sign : 0, across === "z" ? sign : 0);
    // An unbalanced landing rolls off the edge toward the unsupported wheels.
    this.railSlip = {
      x: point.x - prop.x, z: point.z - prop.z, until: this.time + 0.62, lean: table ? 0.46 : 0.84,
    };
  }

  private moveBoard(
    dx: number,
    dz: number,
    dt: number,
    support: Surface,
    grindPropId?: string,
  ) {
    const state = this.state;
    let position = { x: state.x, z: state.z };
    let remaining = { x: dx, z: dz };
    const velocity = { x: dx / dt, z: dz / dt };
    const clearance = 0.002;
    const halfWidth =
      BOARD_FOOTPRINT.halfWidth * Math.abs(Math.cos(state.flipAngle)) +
      BOARD_PIVOT * Math.abs(Math.sin(state.flipAngle));
    const halfLength = BOARD_FOOTPRINT.halfLength;
    const c = Math.cos(state.heading),
      s = Math.sin(state.heading);
    const limits = {
      x:
        PARK_SIZE.width / 2 -
        PARK_CURB_WIDTH -
        Math.abs(c) * halfWidth -
        Math.abs(s) * halfLength,
      z:
        PARK_SIZE.depth / 2 -
        PARK_CURB_WIDTH -
        Math.abs(s) * halfWidth -
        Math.abs(c) * halfLength,
    };
    const trimVelocity = (v: Motion, normal: Motion) => {
      const inward = v.x * normal.x + v.z * normal.z;
      if (inward >= 0) return;
      v.x -= inward * normal.x;
      v.z -= inward * normal.z;
    };

    this.pressedAgainstWall = false;
    for (let pass = 0; pass < 4; pass++) {
      let hit: SweepHit | null = null;
      for (const axis of ["x", "z"] as const) {
        const start = position[axis],
          delta = remaining[axis],
          limit = limits[axis];
        if (Math.abs(start) <= limit && Math.abs(start + delta) <= limit)
          continue;
        const side = Math.sign(Math.abs(start) > limit ? start : start + delta);
        const depth = Math.max(0, Math.abs(start) - limit);
        const time = depth > 0 ? 0 : (side * limit - start) / delta;
        const normal = axis === "x" ? { x: -side, z: 0 } : { x: 0, z: -side };
        if (!hit || time < hit.time) hit = { time, normal, depth, curb: true };
      }
      const reach =
        Math.hypot(halfWidth, halfLength) +
        Math.hypot(remaining.x, remaining.z);
      for (const { prop, parts, radius } of this.walls) {
        if (
          prop.id === grindPropId ||
          (!state.grounded && prop.id === this.ledgeExit?.propId &&
            this.time <= this.ledgeExit.until) ||
          Math.abs(position.x - prop.x) > radius + reach ||
          Math.abs(position.z - prop.z) > radius + reach
        )
          continue;
        const size = DIMENSIONS[prop.kind];
        const local = toLocal(prop, position.x, position.z);
        if (prop.id === this.takeoffSupport && state.vy > 0) {
          const next = sampleSurface(
            prop,
            position.x + remaining.x,
            position.z + remaining.z,
          );
          if (!next || state.y + state.vy * dt >= next.height - clearance)
            continue;
        }
        const end = toLocal(
          prop,
          position.x + remaining.x,
          position.z + remaining.z,
        );
        const move = { x: end.x - local.x, z: end.z - local.z };
        if (!state.grounded && !this.flip && state.vy <= 0 && isLedge(prop) &&
          this.canSlideOverEdge(prop, position.x + remaining.x, position.z + remaining.z))
          continue;
        const boardAngle = state.heading - prop.rotation;
        // At a crest the wheel-supported root can sit below the deck height.
        // Use the underlying surface for side sweeps while already riding it.
        const collisionHeight = state.grounded && support.propId === prop.id
          ? Math.max(state.y, support.height)
          : state.y;
        const climbingRearBank =
          state.grounded &&
          isStairs(prop) &&
          support.propId === prop.id &&
          local.z >= STAIR_RUNUP_END &&
          move.z < 0;
        const ridingBank =
          state.grounded &&
          prop.kind === "bank" &&
          support.propId === prop.id;
        for (const part of parts) {
          let { minZ, maxZ } = part;
          if (climbingRearBank && maxZ === STAIR_RUNUP_END) continue;
          if (ridingBank && minZ === BANK_TOP_START && maxZ === BANK_TOP_END)
            continue;
          // Wheels can follow a continuous incline from its low end.
          if (part.bank) {
            const front = part.bank === "front";
            const toe = front ? minZ : maxZ;
            const along = front ? move.z : -move.z;
            const onBank =
              support.propId === prop.id && local.z >= minZ && local.z <= maxZ;
            const distanceToToe = front ? toe - local.z : local.z - toe;
            const enteringToe =
              along > Math.abs(move.x) * 0.6 &&
              distanceToToe >= -clearance &&
              Math.abs(local.x + (move.x * Math.max(0, distanceToToe)) / along) <=
                size.width / 2;
            // The deck can overhang the shoulder while its wheels climb the
            // toe or roll off a surface that is already supporting the board.
            if (state.grounded && (onBank || enteringToe)) continue;
            const fraction = clamp((collisionHeight + 0.04) / part.height, 0, 1);
            if (front) minZ += (maxZ - minZ) * fraction;
            else maxZ -= (maxZ - minZ) * fraction;
          }
          if (collisionHeight >= part.height - clearance || maxZ - minZ < clearance)
            continue;
          const candidate = sweepProp(
            local,
            move,
            boardAngle,
            halfWidth,
            halfLength,
            {
              x: 0,
              minZ,
              maxZ,
              halfWidth: part.radius ?? size.width / 2,
              radius: part.radius,
            },
          );
          if (!candidate || (hit && candidate.time >= hit.time)) continue;
          const world = toWorld(prop, candidate.normal.x, candidate.normal.z);
          hit = {
            ...candidate,
            normal: { x: world.x - prop.x, z: world.z - prop.z },
          };
        }
      }
      if (!hit) {
        position.x += remaining.x;
        position.z += remaining.z;
        break;
      }
      this.pressedAgainstWall = true;
      const separation = hit.depth + (hit.curb ? 0 : 0.00015);
      position.x += remaining.x * hit.time + hit.normal.x * separation;
      position.z += remaining.z * hit.time + hit.normal.z * separation;
      remaining.x *= 1 - hit.time;
      remaining.z *= 1 - hit.time;
      trimVelocity(remaining, hit.normal);
      trimVelocity(velocity, hit.normal);
    }
    state.x = clamp(position.x, -limits.x, limits.x);
    state.z = clamp(position.z, -limits.z, limits.z);
    if (!this.pressedAgainstWall) return;
    if (state.grounded) {
      const speed = Math.hypot(velocity.x, velocity.z) * 0.985;
      state.speed = speed > 0.006 ? Math.sign(state.speed) * speed : 0;
      this.slideHeading = state.speed
        ? Math.atan2(velocity.x, velocity.z)
        : null;
      if (this.slideHeading !== null) state.travelHeading = this.slideHeading;
    } else {
      this.flightX = velocity.x * 0.985;
      this.flightZ = velocity.z * 0.985;
      this.syncFlightSpeed();
    }
  }

  private pathSlope(prop: ParkProp, position: number) {
    return prop.kind === "stairrail" && position < STAIR_TOP
      ? STAIR_HEIGHT / STAIR_RUN
      : 0;
  }
  private railHeight(prop: ParkProp, position: number, edgeHeight?: number) {
    return edgeHeight ?? (prop.kind === "stairrail"
      ? stairRailHeight(position)
      : DIMENSIONS[prop.kind].height);
  }

  private railSupportHeight(prop: ParkProp, x: number, z: number, nominal: number, edgeHeight?: number) {
    const rail = this.rails.find((candidate) => candidate.prop.id === prop.id);
    if (!rail) return nominal;
    const state = this.state;
    const local = toLocal(prop, x, z);
    const start = { ...local, y: nominal + 0.18 };
    const end = { ...local, y: nominal - 0.002 };
    const pose = {
      heading: state.heading - prop.rotation,
      pitch: state.pitch,
      roll: state.roll,
      flipAngle: 0,
    };
    let height = nominal;
    for (let i = 0; i < rail.supportCount; i++) {
      const solid = rail.solids[i];
      if (prop.kind === "table" && solid.maxTop !== edgeHeight) continue;
      const hit = sweepRailBeam(solid, start, end, pose);
      if (hit && hit.normal.y > 0.12)
        height = Math.max(height, start.y - 0.182 * hit.time - 0.002);
    }
    return height;
  }

  private deckSlide(
    prop: ParkProp,
    path: RailPath,
    x: number,
    z: number,
    heading: number,
  ): DeckSlide | null {
    const local = toLocal(prop, x, z);
    const angle = heading - prop.rotation;
    const cross = path.axis === "x" ? local.z : local.x;
    const noseAcross = path.axis === "x" ? Math.cos(angle) : Math.sin(angle);
    if (Math.abs(noseAcross) < (prop.kind === "stairrail" ? 0.84 : 0.78)) return null;
    const contact = (path.cross - cross) / noseAcross;
    const ledge = path.edgeHeight !== undefined;
    // For a solid face, the nose must cross from the outside. An
    // approach that swings the rear truck over first is a lipslide.
    if (ledge && (contact < 0 || noseAcross * path.cross >= 0)) return null;
    if (contact >= 0.405 && contact <= 0.565)
      return { label: "NOSESLIDE", z: contact, y: deckClearance(contact), pitch: 0.16 };
    if (Math.abs(contact) > (ledge ? 0.12 : 0.22)) return null;
    const pitch = ledge
      ? -Math.atan2(BOARD_CONTACT.deck + 0.018, TRUCK_Z - contact)
      : 0;
    return { label: "BOARDSLIDE", z: contact, y: deckClearance(contact), pitch };
  }

  private canSlideOverEdge(prop: ParkProp, x: number, z: number) {
    const state = this.state;
    const { height } = DIMENSIONS[prop.kind];
    if (state.y < height - 0.2) return false;
    const local = toLocal(prop, x, z);
    if (Math.abs(local.x) > DIMENSIONS[prop.kind].width / 2 + 0.03) return false;
    for (const { prop: owner, path } of this.slidePaths) {
      if (owner.id !== prop.id) continue;
      const slide = this.deckSlide(prop, path, x, z, state.heading);
      if (slide && this.clearsEdge(slide, height)) return true;
    }
    return false;
  }

  private clearsEdge(slide: DeckSlide, height: number) {
    const { y, heading, pitch, roll } = this.state;
    const deck = rotatedContact(heading, pitch, roll, slide.y, slide.z);
    if (y + deck.y < height - 0.045) return false;
    if (slide.label === "NOSESLIDE") return true;
    const frontWheel = rotatedContact(heading, pitch, roll, 0, TRUCK_Z);
    return y + frontWheel.y >= height - 0.028;
  }

  private planePose(
    prop: ParkProp,
    axis: "x" | "z",
    position: number,
    heading: number,
    slidePitch = 0,
  ) {
    const positive = prop.rotation + (axis === "x" ? Math.PI / 2 : 0);
    // The two trucks straddle the bend between the handrail's plateau
    // and descent, so board pitch changes over one wheelbase.
    const grade =
      prop.kind === "stairrail"
        ? (STAIR_HEIGHT / STAIR_RUN) *
          clamp((STAIR_TOP + TRUCK_Z - position) / (2 * TRUCK_Z), 0, 1)
        : 0;
    const pitch = -Math.atan(grade * Math.cos(heading - positive)) + slidePitch;
    return {
      pitch,
      roll: Math.atan(grade * Math.sin(positive - heading) * Math.cos(pitch)),
    };
  }

  private prepareContact(dt: number) {
    const state = this.state;
    let targetPitch = 0,
      targetRoll = 0;
    // Anticipate the slope only on a falling, aligned route to a nearby rail.
    if (state.vy < 0 && !this.flip) {
      const nextX = state.x + this.flightX * 0.09;
      const nextZ = state.z + this.flightZ * 0.09;
      const landing = this.surfaceAt(nextX, nextZ, state.y + STEP_HEIGHT);
      if (state.y - landing.height < 0.55) {
        const forwardSlope =
          landing.gradientX * Math.sin(state.heading) +
          landing.gradientZ * Math.cos(state.heading);
        const rightSlope =
          landing.gradientX * Math.cos(state.heading) -
          landing.gradientZ * Math.sin(state.heading);
        targetPitch = -Math.atan(forwardSlope);
        targetRoll = Math.atan(rightSlope * Math.cos(targetPitch));
      }
      for (const prop of this.props) {
        if (prop.kind !== "stairrail") continue;
        const local = toLocal(prop, nextX, nextZ);
        if (
          Math.abs(local.x) > RAIL_CATCH_REACH + 0.08 ||
          local.z < STAIR_RAIL_MIN ||
          local.z > STAIR_RAIL_MAX
        )
          continue;
        if (Math.abs(Math.cos(state.heading - prop.rotation)) < RAIL_ALIGNMENT)
          continue;
        if (
          Math.abs(state.y + BOARD_CONTACT.truck - stairRailHeight(local.z)) >
          0.5
        )
          continue;
        ({ pitch: targetPitch, roll: targetRoll } = this.planePose(
          prop,
          "z",
          local.z,
          state.heading,
        ));
        break;
      }
      for (const { prop, path } of this.slidePaths) {
        const point = toLocal(prop, nextX, nextZ);
        const along = path.axis === "x" ? point.x : point.z;
        if (along < path.min || along > path.max) continue;
        if (Math.abs(state.y + BOARD_CONTACT.deck - this.railHeight(prop, along, path.edgeHeight)) > 0.33)
          continue;
        const slide = this.deckSlide(prop, path, nextX, nextZ, state.heading);
        if (!slide) continue;
        ({ pitch: targetPitch, roll: targetRoll } = this.planePose(
          prop, path.axis, along, state.heading, slide.pitch,
        ));
        break;
      }
    }
    if (this.launchPose) {
      const release = smooth((this.time - this.launchPose.time) / 0.27);
      targetPitch += (this.launchPose.pitch - targetPitch) * (1 - release);
      targetRoll += (this.launchPose.roll - targetRoll) * (1 - release);
    }
    if (this.railSlip && this.railSlip.until > this.time && !this.flip) {
      const { x, z, lean } = this.railSlip;
      targetPitch += lean * (x * Math.sin(state.heading) + z * Math.cos(state.heading));
      targetRoll -= lean * 0.65 * (x * Math.cos(state.heading) - z * Math.sin(state.heading));
    }
    state.pitch = approach(state.pitch, targetPitch, 23, dt);
    state.roll = approach(state.roll, targetRoll, 23, dt);
  }

  private obstacleSide(prop: ParkProp, path: RailPath): SkateSide | null {
    const launch = this.launchPose;
    if (!launch) return null;
    const local = toLocal(prop, launch.x, launch.z);
    const cross = (path.axis === "x" ? local.z : local.x) - path.cross;
    // A regular stance faces the board's toe edge (local -X).
    const toe = launch.heading - Math.PI / 2 - prop.rotation;
    const toeAcross = path.axis === "x" ? Math.cos(toe) : Math.sin(toe);
    if (Math.abs(cross) < 0.055 || Math.abs(toeAcross) < 0.5) return null;
    return -cross * toeAcross > 0 ? "FS" : "BS";
  }

  private tryGrind(input: SimulationInput, previousY: number) {
    const state = this.state;
    if (
      state.grounded ||
      state.vy > 0 ||
      this.grindCooldown > 0 ||
      Math.abs(state.flipAngle) > 0.12 ||
      this.flip ||
      this.yaw ||
      this.catching
    )
      return false;
    const heading = state.heading;
    const speed = Math.hypot(this.flightX, this.flightZ);
    for (const { prop, path } of this.slidePaths) {
      const positiveHeading =
        prop.rotation + (path.axis === "x" ? Math.PI / 2 : 0);
      const alongVelocity =
        this.flightX * Math.sin(positiveHeading) +
        this.flightZ * Math.cos(positiveHeading);
      const { edgeHeight } = path;
      const ledge = edgeHeight !== undefined;
      const slide = this.deckSlide(prop, path, state.x, state.z, heading);
      const sloped = prop.kind === "stairrail";
      const alignment = ledge
        ? LEDGE_ALIGNMENT
        : sloped ? RAIL_ALIGNMENT : FLAT_RAIL_ALIGNMENT;
      const catchReach = prop.kind === "flatbar" ? 0.215 : RAIL_CATCH_REACH;
      if (
        Math.abs(alongVelocity) < 0.45 ||
        Math.abs(alongVelocity) < speed * alignment ||
        (!slide && Math.abs(Math.cos(heading - positiveHeading)) < alignment)
      )
        continue;
      // The inside wheels ride the solid cap. A round rail can catch one axle first.
      const contactZ = slide?.z ?? 0;
      const contactY = slide?.y ?? (ledge ? 0 : BOARD_CONTACT.truck);
      const side = Math.sign(path.cross);
      const contactX = ledge && !slide
        ? side * Math.sign(Math.sin(heading - prop.rotation)) * WHEEL_X
        : 0;
      const offset = rotatedContact(
        heading,
        state.pitch,
        state.roll,
        contactY,
        contactZ,
        contactX,
      );
      const local = toLocal(prop, state.x + offset.x, state.z + offset.z);
      const along = path.axis === "x" ? local.x : local.z;
      const cross = path.axis === "x" ? local.z : local.x;
      if (along < path.min || along > path.max) continue;
      const crossError = cross - path.cross;
      if (!slide && (
        ledge
          ? (toLocal(prop, state.x, state.z).z - path.cross) * side < 0
          : Math.abs(crossError) > catchReach
      ))
        continue;
      const axleGap = (z: number) => {
        const truck = rotatedContact(
          heading,
          state.pitch,
          state.roll,
          contactY,
          z,
          contactX,
        );
        const point = toLocal(prop, state.x + truck.x, state.z + truck.z);
        const transverse = path.axis === "x" ? point.z : point.x;
        const length = path.axis === "x" ? point.x : point.z;
        const gap = transverse - path.cross;
        if (length < path.min - TRUCK_Z || length > path.max + TRUCK_Z)
          return Infinity;
        return ledge ? gap * side : Math.abs(gap);
      };
      if (!slide) {
        const front = axleGap(TRUCK_Z);
        const rear = axleGap(-TRUCK_Z);
        if (ledge) {
          // Let the second truck settle into line after the first reaches
          // the cap, provided both are still within a wheel's reach.
          if (Math.min(front, rear) > 0.035 || Math.max(front, rear) > 0.105)
            continue;
        } else if (Math.min(front, rear) > catchReach) continue;
      } else if (ledge && !this.clearsEdge(slide, edgeHeight)) continue;
      const slope = this.pathSlope(prop, along);
      if (state.vy > slope * alongVelocity) continue;
      const nominal = this.railHeight(prop, along, edgeHeight) - offset.y;
      if (state.y > nominal + 0.18 || previousY < nominal - 0.04) continue;
      // A wheel can touch first on a slightly off-centre entry. Use the
      // board's swept shape to set the supporting height before it centres.
      const support = this.railSupportHeight(prop, state.x, state.z, nominal, edgeHeight);
      const error = state.y - support;
      if (error > (sloped ? 0.012 : 0.022) || previousY < support - 0.04) continue;
      const base = this.planePose(prop, path.axis, along, heading, slide?.pitch);
      const pitchTolerance = sloped ? 0.34 : 0.2;
      if (
        Math.abs(state.pitch - base.pitch) > pitchTolerance ||
        Math.abs(state.roll - base.roll) > (sloped ? 0.18 : 0.22)
      )
        continue;
      const direction: 1 | -1 = alongVelocity > 0 ? 1 : -1;
      const travelHeading = wrapAngle(
        positiveHeading + (direction < 0 ? Math.PI : 0),
      );
      const targetCross = ledge && !slide
        ? path.cross - side * 0.03
        : path.cross;
      const localVelocity = toLocal(
        prop,
        prop.x + this.flightX,
        prop.z + this.flightZ,
      );
      const crossVelocity =
        path.axis === "x" ? localVelocity.z : localVelocity.x;
      if (slide && Math.abs(crossError) > 0.07) continue;
      const exitHeading = travelHeading +
        (Math.cos((this.launchPose?.heading ?? travelHeading) - travelHeading) < 0 ? Math.PI : 0);
      const grind: GrindState = {
        propId: prop.id,
        label: slide?.label ?? "50–50",
        side: this.obstacleSide(prop, path),
        axis: path.axis,
        position: along,
        cross,
        targetCross,
        crossVelocity:
          (targetCross - cross) * crossVelocity > 0
            ? Math.sign(crossVelocity) *
              Math.min(
                Math.abs(crossVelocity) * 0.6,
                Math.abs(targetCross - cross) * GRIND_ALIGN_RATE,
              )
            : 0,
        min: path.min,
        max: path.max,
        direction,
        speed: Math.abs(alongVelocity),
        travelHeading,
        boardAngle: wrapAngle(heading - travelHeading),
        contactX,
        contactY,
        contactZ,
        edgeHeight,
        supportPitch: slide?.pitch ?? 0,
        exitHeading: wrapAngle(exitHeading),
        entrySteer: Number(input.left) - Number(input.right),
        pitchOffset: state.pitch - base.pitch,
        rollOffset: state.roll - base.roll,
        slope,
      };
      // Resolve height on contact. The short alignment runs over subsequent
      // frames and preserves the component of speed along the rail.
      state.y -= error;
      this.finishAirTurn(false);
      this.railSlip = null;
      this.bufferedUntil = -Infinity;
      state.grind = grind;
      state.speed = grind.speed;
      state.travelHeading = travelHeading;
      state.vy = grind.slope * direction * grind.speed;
      state.trickName = grindName(grind);
      state.trickTime = 0.35;
      return true;
    }
    return false;
  }

  private advanceGrind(dt: number, input: SimulationInput) {
    const state = this.state,
      grind = state.grind;
    if (!grind) return;
    const prop = this.props.find((candidate) => candidate.id === grind.propId);
    const steer = Number(input.left) - Number(input.right);
    if (!prop || (steer && steer !== grind.entrySteer)) {
      this.leaveGrind(undefined, steer);
      return;
    }
    grind.entrySteer = steer;
    const previous = { x: state.x, y: state.y, z: state.z };
    grind.slope = this.pathSlope(
      prop,
      clamp(grind.position, grind.min, grind.max),
    );
    const gravity =
      (-GRAVITY * grind.slope * grind.direction) /
      (1 + grind.slope * grind.slope);
    grind.speed = clamp(
      grind.speed +
        (gravity - (input.backward ? 6 : grind.label === "50–50" ? 0.35 : 0.62)) * dt,
      0,
      MAX_SPEED,
    );
    grind.position += grind.direction * grind.speed * dt;
    const error = grind.cross - grind.targetCross;
    const rate = GRIND_ALIGN_RATE;
    const damp = Math.exp(-rate * dt);
    const impulse = grind.crossVelocity + rate * error;
    grind.cross = grind.targetCross + (error + impulse * dt) * damp;
    grind.crossVelocity = (grind.crossVelocity - rate * impulse * dt) * damp;
    const sliding = grind.label !== "50–50";
    const angle = sliding
      ? Math.sign(grind.boardAngle) * Math.PI / 2
      : Math.abs(grind.boardAngle) > Math.PI / 2
        ? Math.sign(grind.boardAngle) * Math.PI : 0;
    grind.boardAngle = approach(grind.boardAngle, angle, 13, dt);
    grind.pitchOffset = approach(grind.pitchOffset, 0, 13, dt);
    grind.rollOffset = approach(grind.rollOffset, 0, 13, dt);
    const heading = wrapAngle(grind.travelHeading + grind.boardAngle);
    const lastContact = clamp(grind.position, grind.min, grind.max);
    const overhang = grind.position - lastContact;
    const base = this.planePose(
      prop, grind.axis, lastContact, heading, grind.supportPitch,
    );
    state.pitch = base.pitch + grind.pitchOffset;
    state.roll = base.roll + grind.rollOffset;
    const offset = rotatedContact(
        heading,
        state.pitch,
        state.roll,
        grind.contactY,
        grind.contactZ,
        grind.contactX,
      ),
      point =
        grind.axis === "x"
          ? toWorld(prop, grind.position, grind.cross)
          : toWorld(prop, grind.cross, grind.position);
    // The leading truck can roll past the endpoint while the trailing
    // truck still supports the board on the same tangent.
    state.y =
      this.railHeight(prop, lastContact, grind.edgeHeight) + grind.slope * overhang - offset.y;
    state.heading = heading;
    const x = point.x - offset.x;
    const z = point.z - offset.z;
    state.y = this.railSupportHeight(prop, x, z, state.y, grind.edgeHeight);
    this.moveBoard(
      x - previous.x,
      z - previous.z,
      dt,
      FLOOR,
      prop.id,
    );
    state.distance += Math.hypot(state.x - previous.x, state.z - previous.z);
    if (this.pressedAgainstWall) {
      this.leaveGrind({ x: this.flightX, z: this.flightZ });
      return;
    }
    this.flightX = Math.sin(grind.travelHeading) * grind.speed;
    this.flightZ = Math.cos(grind.travelHeading) * grind.speed;
    if (this.resolveRailHit(previous, prop.id)) {
      this.leaveGrind({ x: this.flightX, z: this.flightZ });
      return;
    }
    state.speed = grind.speed;
    state.travelHeading = grind.travelHeading;
    state.vy = grind.slope * grind.direction * grind.speed;
    state.grounded = false;
    state.trickName = grindName(grind);
    state.trickTime = 0.35;
    const bearing = sliding
      ? deckHalfWidth(grind.contactZ) * Math.abs(Math.sin(grind.boardAngle))
      : TRUCK_Z * Math.abs(Math.cos(grind.boardAngle));
    if (
      Math.abs(overhang) >= bearing ||
      grind.speed < 0.18
    )
      this.leaveGrind();
  }

  private leaveGrind(velocity?: Motion, steer = 0) {
    const state = this.state,
      grind = state.grind;
    if (!grind) return;
    state.travelHeading = grind.travelHeading;
    this.flightX = velocity?.x ?? Math.sin(grind.travelHeading) * grind.speed;
    this.flightZ = velocity?.z ?? Math.cos(grind.travelHeading) * grind.speed;
    this.flightActive = true;
    state.vy = grind.slope * grind.direction * grind.speed;
    state.grind = null;
    state.grounded = false;
    this.grindCooldown = 0.3;
    const prop = this.props.find((item) => item.id === grind.propId);
    if (steer && !velocity && prop && grind.edgeHeight === undefined) {
      this.railSlip = {
        x: steer * Math.cos(grind.travelHeading),
        z: -steer * Math.sin(grind.travelHeading),
        until: this.time + 0.32,
        lean: 0.18,
      };
    }
    if (grind.label !== "50–50") {
      if (!velocity && prop && grind.edgeHeight !== undefined) {
        const side = Math.sign(grind.targetCross);
        this.flightX += Math.sin(prop.rotation) * side * 0.52;
        this.flightZ += Math.cos(prop.rotation) * side * 0.52;
        if (isLedge(prop)) this.ledgeExit = { propId: prop.id, until: this.time + 0.24 };
      }
      this.beginFlightPose();
      const from = state.heading;
      this.yaw = {
        from,
        to: from + wrapAngle(grind.exitHeading - from),
        start: this.time,
        duration: clamp(this.remainingFlight() * 0.84, 0.10, 0.24),
      };
    }
    this.syncFlightSpeed();
  }
}
