export type PropKind =
  | "ledge"
  | "rail"
  | "ramp"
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
export const BOARD_FOOTPRINT = { halfWidth: 0.19, halfLength: 0.6 };
export const MAX_PROPS = 48;
export const STAIR_STEPS = 6;
export const STAIR_HEIGHT = 1.2;
export const STAIR_RUN = 3.6;
export const STAIR_START = -6;
export const STAIR_TOP = -2.4;
export const RUNUP_END = 3.6;
export const ACCESS_END = 6;
export const STAIR_RAIL_MIN = -5.9;
export const STAIR_RAIL_MAX = -1.4;
export const BOARD_CONTACT = { truck: 0.053, deck: 0.2275 };
export const PROP_KINDS: PropKind[] = [
  "ledge",
  "rail",
  "ramp",
  "stairs",
  "stairrail",
  "bin",
  "table",
];
export const DIMENSIONS: Record<PropKind, PropDimensions> = {
  ledge: { width: 3.6, depth: 1.05, height: 0.55 },
  rail: { width: 3.8, depth: 0.16, height: 0.68 },
  ramp: { width: 2.8, depth: 3.2, height: 1.05 },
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
