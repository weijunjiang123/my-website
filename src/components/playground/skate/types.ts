export type PropKind =
  | "ledge"
  | "manualpad"
  | "rail"
  | "flatbar"
  | "ramp"
  | "bank"
  | "stairs"
  | "stairrail"
  | "bin"
  | "table";
export type ParkTheme = "plaza" | "warehouse" | "rooftop";
export type ParkMode = "build" | "play";
export type ParkProp = {
  id: string;
  kind: PropKind;
  x: number;
  z: number;
  rotation: number;
};
export type PropDimensions = { width: number; depth: number; height: number };
export const PARK_SIZE = { width: 44, depth: 36 };
export const PARK_CURB_WIDTH = 0.24;
// Street setup proportions measured against an 8.25 × 31.95-inch double kick.
export const BOARD_FOOTPRINT = { halfWidth: 0.155, halfLength: 0.6 };
export const SKATEBOARD = {
  thickness: 0.016,
  wheelRadius: 0.04,
  wheelHalfWidth: 0.0185,
  wheelX: 0.13,
  mountZ: 0.308,
  axleZ: 0.326,
  truckHeight: 0.081,
  hangerRadius: 0.019,
};
export const BOARD_CLEARANCE = SKATEBOARD.wheelRadius + SKATEBOARD.truckHeight;
export const BOARD_PIVOT = BOARD_CLEARANCE + SKATEBOARD.thickness / 2;
export const MAX_PROPS = 48;
export const BANK_TOP_START = -1.2;
export const BANK_TOP_END = 1.2;
export const STAIR_STEPS = 6;
export const STAIR_HEIGHT = 1.2;
export const STAIR_RUN = 3.6;
export const STAIR_START = -6;
export const STAIR_TOP = -2.4;
export const RUNUP_END = 3.6;
export const ACCESS_END = 6;
export const STAIR_RAIL_MIN = -5.9;
export const STAIR_RAIL_MAX = -1.4;
export const ROUND_RAIL_RADIUS = 0.055;
export const ROUND_RAIL_POST_RADIUS = 0.04;
export const RAIL_POST_SPACING = 0.36;
export const STAIR_RAIL_RADIUS = 0.045;
export const STAIR_RAIL_POST_RADIUS = 0.032;
export const STAIR_RAIL_POSTS = [
  STAIR_RAIL_MIN + 0.3,
  (STAIR_RAIL_MIN + STAIR_TOP) / 2,
  STAIR_RAIL_MAX - 0.2,
];
export const FLAT_BAR_TUBE_HEIGHT = 0.105;
export const FLAT_BAR_TUBE_DEPTH = 0.14;
export const FLAT_BAR_POST_HALF = 0.045;
export const BOARD_CONTACT = {
  truck: SKATEBOARD.wheelRadius - SKATEBOARD.hangerRadius,
  deck: BOARD_CLEARANCE,
};
export function deckHalfWidth(z: number) {
  const { halfLength, halfWidth } = BOARD_FOOTPRINT;
  const shoulder = z >= 0 ? 0.423 : 0.441;
  const round = Math.max(0, (Math.abs(z) - shoulder) / (halfLength - shoulder));
  const taper = z >= 0 ? 0.02 : 0.045;
  return halfWidth * (1 - taper * (z / halfLength) ** 2) *
    Math.sqrt(Math.max(0, 1 - round ** 2));
}
export function deckKickHeight(localZ: number) {
  const nose = localZ >= 0;
  const fromBend = Math.max(0, Math.abs(localZ) - (nose ? 0.34 : 0.356));
  const transition = 0.072;
  const bend = Math.min(transition, fromBend);
  return (
    Math.tan(((nose ? 22 : 20) * Math.PI) / 180) *
    (bend * bend / (2 * transition) + Math.max(0, fromBend - transition))
  );
}
export const PROP_KINDS: PropKind[] = [
  "ramp",
  "bank",
  "ledge",
  "manualpad",
  "rail",
  "flatbar",
  "stairs",
  "stairrail",
  "bin",
  "table",
];
export const DIMENSIONS: Record<PropKind, PropDimensions> = {
  ledge: { width: 3.6, depth: 1.05, height: 0.55 },
  manualpad: { width: 3.8, depth: 1.8, height: 0.28 },
  rail: { width: 3.8, depth: 0.16, height: 0.68 },
  flatbar: { width: 4.6, depth: 0.30, height: 0.44 },
  ramp: { width: 2.8, depth: 3.2, height: 1.05 },
  bank: { width: 4.6, depth: 7.2, height: 1.05 },
  stairs: { width: 4.2, depth: 12, height: 1.2 },
  stairrail: { width: 4.2, depth: 12, height: 2.1 },
  bin: { width: 0.85, depth: 0.85, height: 1.05 },
  table: { width: 3, depth: 2.2, height: 1.05 },
};
export const DEFAULT_PROPS: ParkProp[] = [
  { id: "rail-1", kind: "rail", x: 0, z: 0.3, rotation: 0 },
  { id: "ledge-1", kind: "ledge", x: 6, z: 1, rotation: 0 },
  { id: "ramp-1", kind: "ramp", x: 6.8, z: 6.5, rotation: Math.PI },
  { id: "bin-1", kind: "bin", x: -8, z: 5.8, rotation: 0 },
  { id: "table-1", kind: "table", x: 7, z: -13, rotation: 0 },
  { id: "stairs-1", kind: "stairs", x: -11, z: -8, rotation: Math.PI / 2 },
  { id: "stairrail-1", kind: "stairrail", x: 10, z: -7, rotation: Math.PI / 2 },
  { id: "ledge-2", kind: "ledge", x: -10, z: 8, rotation: Math.PI / 2 },
  { id: "rail-2", kind: "rail", x: 12, z: 8, rotation: -Math.PI / 4 },
  { id: "flatbar-1", kind: "flatbar", x: 0, z: 9.8, rotation: 0 },
  { id: "bank-1", kind: "bank", x: -12, z: -2, rotation: Math.PI / 2 },
  { id: "manualpad-1", kind: "manualpad", x: -1.5, z: -4.6, rotation: 0 },
];
export const newDefaultProps = () => DEFAULT_PROPS.map((prop) => ({ ...prop }));
export function toLocal(prop: ParkProp, x: number, z: number) {
  const dx = x - prop.x,
    dz = z - prop.z;
  const c = Math.cos(prop.rotation),
    s = Math.sin(prop.rotation);
  return { x: c * dx - s * dz, z: s * dx + c * dz };
}
export function toWorld(prop: ParkProp, x: number, z: number) {
  const c = Math.cos(prop.rotation),
    s = Math.sin(prop.rotation);
  return { x: prop.x + c * x + s * z, z: prop.z - s * x + c * z };
}
export function railPracticeSpawn(prop: ParkProp, direction = 1) {
  const { width, depth } = DIMENSIONS[prop.kind];
  const edge = prop.kind === "ledge" || prop.kind === "manualpad" || prop.kind === "table";
  const approach = Math.PI / 2 + (edge ? 0.075 : 0.155);
  const offset = edge ? depth / 2 + (prop.kind === "manualpad" ? 0.84 : 0.46) : 0.74;
  const extraRunUp = 0.52;
  return {
    ...toWorld(
      prop,
      -direction * (width / 2 + 3.6 + extraRunUp * Math.sin(approach)),
      offset - extraRunUp * Math.cos(approach),
    ),
    heading: prop.rotation + direction * approach,
  };
}
export function bankHeight(localZ: number) {
  const { depth, height } = DIMENSIONS.bank;
  const halfDepth = depth / 2;
  const front = (localZ + halfDepth) / (BANK_TOP_START + halfDepth);
  const rear = (halfDepth - localZ) / (halfDepth - BANK_TOP_END);
  return height * Math.max(0, Math.min(1, front, rear));
}
export function bankGradient(localZ: number) {
  const { depth, height } = DIMENSIONS.bank;
  const halfDepth = depth / 2;
  if (localZ < -halfDepth || localZ > halfDepth) return 0;
  if (localZ < BANK_TOP_START) return height / (BANK_TOP_START + halfDepth);
  if (localZ > BANK_TOP_END) return -height / (halfDepth - BANK_TOP_END);
  return 0;
}
export function stairHeight(localZ: number) {
  if (localZ > RUNUP_END)
    return (
      STAIR_HEIGHT *
      Math.max(0, (ACCESS_END - localZ) / (ACCESS_END - RUNUP_END))
    );
  if (localZ >= STAIR_TOP) return STAIR_HEIGHT;
  const t = (localZ - STAIR_START) / STAIR_RUN;
  return (
    (Math.min(STAIR_STEPS, Math.max(1, Math.floor(t * STAIR_STEPS) + 1)) *
      STAIR_HEIGHT) /
    STAIR_STEPS
  );
}
export function stairGradient(localZ: number) {
  return localZ > RUNUP_END ? -STAIR_HEIGHT / (ACCESS_END - RUNUP_END) : 0;
}
export function stairRailHeight(localZ: number) {
  const t = Math.max(0, Math.min(1, (localZ - STAIR_START) / STAIR_RUN));
  return 0.9 + STAIR_HEIGHT * t;
}
export function clampProp(prop: ParkProp): ParkProp {
  const size = DIMENSIONS[prop.kind];
  const c = Math.abs(Math.cos(prop.rotation)),
    s = Math.abs(Math.sin(prop.rotation));
  const halfX = (size.width * c + size.depth * s) / 2;
  const halfZ = (size.width * s + size.depth * c) / 2;
  return {
    ...prop,
    x: Math.max(
      -PARK_SIZE.width / 2 + halfX + 0.3,
      Math.min(PARK_SIZE.width / 2 - halfX - 0.3, prop.x),
    ),
    z: Math.max(
      -PARK_SIZE.depth / 2 + halfZ + 0.3,
      Math.min(PARK_SIZE.depth / 2 - halfZ - 0.3, prop.z),
    ),
  };
}
