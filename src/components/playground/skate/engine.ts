import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
export { prepareSkatePhysics } from "./contacts";
import {
  createEnvironment,
  createProp,
  createSkateboard,
  disposeObject,
} from "./models";
import { MAX_TRUCK_ANGLE, SkateSimulation, type SimulationInput } from "./physics";
import { createPlazaSky, PLAZA_HORIZON, PLAZA_SUN } from "./plaza";
import { SkateAudio } from "./audio";
import { createThumbnails } from "./thumbnails";
import {
  DIMENSIONS,
  BOARD_FOOTPRINT,
  BOARD_PIVOT,
  SKATEBOARD,
  PARK_SIZE,
  PARK_CURB_WIDTH,
  MAX_PROPS,
  ACCESS_END,
  toWorld,
  railPracticeSpawn,
  clampProp,
  newDefaultProps,
  type ParkMode,
  type ParkProp,
  type ParkTheme,
  type PropKind,
} from "./types";

export type Telemetry = { kmh: number; action: string };
type Callbacks = {
  onLayout: (props: ParkProp[], canUndo: boolean) => void;
  onSelect: (id: string | null) => void;
  onPlacement: (kind: PropKind | null) => void;
  onTelemetry: (value: Telemetry) => void;
  onReady: (thumbnails: Record<PropKind, string>) => void;
  onNotice: (value: "full" | "placed" | "reset") => void;
};
const input = (): SimulationInput => ({
  forward: false,
  backward: false,
  left: false,
  right: false,
});
const clone = (props: ParkProp[]) => props.map((prop) => ({ ...prop }));

const CAMERA_CLEARANCE_SAMPLES = [0.32, 0.56, 0.8, 1];
const lighting = {
  plaza: {
    fog: PLAZA_HORIZON,
    sun: 0xffefd8,
    position: PLAZA_SUN,
    fill: 0xd7e8ff,
    direct: 4.05,
    ambient: 1.06,
    exposure: 1.04,
  },
  warehouse: {
    fog: 0xb3b8bc,
    sun: 0xffead0,
    position: [-17, 19, -10],
    fill: 0xcbdcf0,
    direct: 2.2,
    ambient: 1.45,
    exposure: 0.88,
  },
  rooftop: {
    fog: 0xccbdb0,
    sun: 0xffb981,
    position: [-20, 9, -12],
    fill: 0xc2d7ff,
    direct: 2.65,
    ambient: 1.6,
    exposure: 0.92,
  },
} as const;

function makeContactShadow() {
  const size = 48;
  const pixels = new Uint8Array(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(
        ((x + 0.5) / size) * 2 - 1,
        ((y + 0.5) / size) * 2 - 1,
      );
      pixels[(y * size + x) * 4 + 3] = Math.round(
        Math.max(0, 1 - distance) ** 1.65 * 255,
      );
    }
  }
  const map = new THREE.DataTexture(pixels, size, size);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return new THREE.Mesh(
    new THREE.PlaneGeometry(0.95, 1.65),
    new THREE.MeshBasicMaterial({
      map,
      color: 0x17202a,
      transparent: true,
      depthWrite: false,
    }),
  );
}

export class SkateEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.1, 140);
  private controls: OrbitControls;
  private environment: THREE.Group;
  private propObjects = new Map<string, THREE.Group>();
  private boardRoot = new THREE.Group();
  private boardContactShadow = makeContactShadow();
  private groundNormal = new THREE.Vector3();
  private planeNormal = new THREE.Vector3(0, 0, 1);
  private sun = new THREE.DirectionalLight();
  private skylight = new THREE.HemisphereLight(0xffffff, 0x87796b);
  private flipPivot = new THREE.Group();
  private boardModel: THREE.Group;
  private boardWheels: THREE.Group[];
  private wheelSpeed = 0;
  private selection = new THREE.Group();
  private ghost: THREE.Group | null = null;
  private grid: THREE.LineSegments;
  private props = newDefaultProps();
  private history: ParkProp[][] = [];
  private simulation = new SkateSimulation(this.props);
  private audio = new SkateAudio();
  private mode: ParkMode = "build";
  private theme: ParkTheme = "plaza";
  private placement: PropKind | null = null;
  private selected: string | null = "table-1";
  private keys = input();
  private heldKeys = new Set<string>();
  private touchKeys = new Map<keyof SimulationInput, Set<number>>();
  private ray = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private resizeObserver: ResizeObserver;
  private frame = 0;
  private lastTime = 0;
  private telemetryTime = 0;
  private nextId = 1;
  private destroyed = false;
  private plazaSky: THREE.DataTexture | null = null;
  private environmentMaps = new Map<"plaza" | "room", THREE.WebGLRenderTarget>();
  private occluders: THREE.Mesh[] = [];
  private occlusionMaterials = new Map<
    THREE.Material,
    { opacity: number; transparent: boolean; depthWrite: boolean }
  >();
  private cameraRay = new THREE.Raycaster();
  private occlusionFrame = 0;
  private drag: {
    id: string;
    pointerId: number;
    offsetX: number;
    offsetZ: number;
    before: ParkProp[];
    moved: boolean;
  } | null = null;
  private buildPosition = new THREE.Vector3(25, 22, 29);
  private buildTarget = new THREE.Vector3(0, 0, 0);
  private followHeading = 0;
  private followLift = 0;
  private followCenter = new THREE.Vector3();
  private followTarget = new THREE.Vector3();
  private followVelocity = 0;
  private followPace = 0;
  private landingVelocity = 0;
  private landingOffset = 0;
  private lastLanding = 0;
  private lastKmh = -1;
  private lastAction = "";
  private reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  private dirty = true;
  private lastDraw = 0;
  private paused = false;
  private lastPopCount = 0;
  private lastGrinding: string | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private callbacks: Callbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    const compact = window.matchMedia(
      "(pointer: coarse), (max-width: 640px)",
    ).matches;
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, compact ? 1.35 : 1.75),
    );
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene.fog = new THREE.Fog(0xc8cac6, 42, 86);
    const sun = this.sun;
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(compact ? 1024 : 2048);
    Object.assign(sun.shadow.camera, {
      left: -31,
      right: 31,
      top: 31,
      bottom: -31,
      near: 0.5,
      far: 88,
    });
    sun.shadow.bias = -0.00023;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 2;
    this.scene.add(sun, this.skylight);
    this.applyLighting();
    this.environment = createEnvironment(this.theme);
    this.scene.add(this.environment);
    this.collectOccluders();
    this.camera.position.copy(this.buildPosition);
    this.camera.lookAt(this.buildTarget);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.copy(this.buildTarget);
    this.controls.enableDamping = !this.reducedMotion.matches;
    this.controls.addEventListener("change", this.invalidate);
    this.controls.dampingFactor = 0.12;
    this.controls.minDistance = 10;
    this.controls.maxDistance = 78;
    this.controls.minPolarAngle = 0.24;
    this.controls.maxPolarAngle = Math.PI * 0.43;
    this.controls.maxTargetRadius = 8;
    this.controls.enablePan = false;

    const lines: number[] = [];
    for (let x = -PARK_SIZE.width / 2; x <= PARK_SIZE.width / 2; x++)
      lines.push(x, 0.008, -PARK_SIZE.depth / 2, x, 0.008, PARK_SIZE.depth / 2);
    for (let z = -PARK_SIZE.depth / 2; z <= PARK_SIZE.depth / 2; z++)
      lines.push(-PARK_SIZE.width / 2, 0.008, z, PARK_SIZE.width / 2, 0.008, z);
    this.grid = new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.Float32BufferAttribute(lines, 3),
      ),
      new THREE.LineBasicMaterial({
        color: 0xf2eef8,
        transparent: true,
        opacity: 0.17,
        depthWrite: false,
      }),
    );
    this.grid.visible = false;
    this.scene.add(this.grid);
    this.scene.add(this.selection);
    this.boardModel = createSkateboard();
    this.boardWheels = (this.boardModel.userData.wheels as THREE.Group[]) ?? [];
    this.boardModel.position.y = -BOARD_PIVOT;
    this.flipPivot.position.y = BOARD_PIVOT;
    this.flipPivot.add(this.boardModel);
    this.boardRoot.add(this.flipPivot);
    this.scene.add(this.boardRoot, this.boardContactShadow);
    this.rebuildProps();
    this.updateSelection();
    this.callbacks.onSelect(this.selected);
    this.emitLayout();

    canvas.addEventListener("blur", this.blur);
    canvas.addEventListener("pointerdown", this.pointerDown, true);
    canvas.addEventListener("pointermove", this.pointerMove);
    canvas.addEventListener("pointerup", this.pointerUp);
    canvas.addEventListener("pointercancel", this.pointerUp);
    canvas.addEventListener("lostpointercapture", this.pointerUp);
    canvas.addEventListener("contextmenu", this.preventContext);
    window.addEventListener("keydown", this.keyDown);
    window.addEventListener("keyup", this.keyUp);
    window.addEventListener("blur", this.blur);
    document.addEventListener("visibilitychange", this.visibility);
    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(canvas.parentElement!);
    this.resize();
    this.callbacks.onReady(createThumbnails());
    this.frame = requestAnimationFrame(this.animate);
  }

  private invalidate = () => { this.dirty = true; };

  private emitLayout() {
    this.invalidate();
    this.callbacks.onLayout(clone(this.props), this.history.length > 0);
  }
  private saveHistory(props = this.props) {
    this.history.push(clone(props));
    if (this.history.length > 30) this.history.shift();
  }
  private rebuildProps() {
    for (const object of this.propObjects.values()) {
      this.scene.remove(object);
      disposeObject(object);
    }
    this.propObjects.clear();
    for (const prop of this.props) {
      const object = createProp(prop.kind);
      object.position.set(prop.x, 0, prop.z);
      object.rotation.y = prop.rotation;
      object.userData.propId = prop.id;
      this.scene.add(object);
      this.propObjects.set(prop.id, object);
    }
    this.simulation.setProps(this.props);
  }

  private updateSelection() {
    this.invalidate();
    for (const child of [...this.selection.children]) {
      this.selection.remove(child);
      disposeObject(child);
    }
    const prop = this.props.find((item) => item.id === this.selected);
    this.selection.visible = this.mode === "build" && !!prop;
    if (!prop) return;
    const size = DIMENSIONS[prop.kind],
      width = size.width + 0.3,
      depth = size.depth + 0.3;
    this.selection.position.set(prop.x, 0.018, prop.z);
    this.selection.rotation.y = prop.rotation;
    const patch = new THREE.Mesh(
      new THREE.PlaneGeometry(width, depth),
      new THREE.MeshBasicMaterial({
        color: 0x7673ee,
        transparent: true,
        opacity: 0.15,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    patch.rotation.x = -Math.PI / 2;
    this.selection.add(patch);
    const border = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-width / 2, 0.001, -depth / 2),
        new THREE.Vector3(width / 2, 0.001, -depth / 2),
        new THREE.Vector3(width / 2, 0.001, depth / 2),
        new THREE.Vector3(-width / 2, 0.001, depth / 2),
      ]),
      new THREE.LineBasicMaterial({ color: 0x7673ee }),
    );
    this.selection.add(border);
    const arc = new THREE.Mesh(
      new THREE.TorusGeometry(
        Math.max(width, depth) / 2 + 0.25,
        0.025,
        5,
        30,
        Math.PI * 0.7,
      ),
      new THREE.MeshBasicMaterial({ color: 0x6763d9 }),
    );
    arc.rotation.x = Math.PI / 2;
    arc.position.y = 0.025;
    arc.userData.action = "rotate";
    this.selection.add(arc);
  }

  private updateProjection() {
    this.invalidate();
    this.camera.fov = this.mode === "play" && this.camera.aspect < 1 ? 46 : 40;
    this.camera.updateProjectionMatrix();
    // The narrow build view pulls the camera back to fit the park horizontally.
    const portraitFogOffset = this.mode === "build"
      ? Math.max(0, 1 - this.camera.aspect) * 100
      : 0;
    const fog = this.scene.fog as THREE.Fog;
    fog.near = (this.theme === "plaza" ? 45 : 42) + portraitFogOffset;
    fog.far = (this.theme === "plaza" ? 104 : 86) + portraitFogOffset;
  }

  private resize = () => {
    if (this.destroyed) return;
    const bounds = this.canvas.parentElement!.getBoundingClientRect();
    const width = Math.max(1, bounds.width),
      height = Math.max(1, bounds.height);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.updateProjection();
    if (this.mode === "build") {
      const scale = Math.max(1, 1.4 / this.camera.aspect);
      this.camera.position.set(25 * scale, 22 * scale, 29 * scale);
      this.controls.target.set(0, 0, 0);
      this.controls.update();
    } else this.lastTime = 0;
  };

  private project(clientX: number, clientY: number) {
    const bounds = this.canvas.getBoundingClientRect();
    if (
      clientX < bounds.left ||
      clientX > bounds.right ||
      clientY < bounds.top ||
      clientY > bounds.bottom
    )
      return null;
    this.pointer.set(
      ((clientX - bounds.left) / bounds.width) * 2 - 1,
      (-(clientY - bounds.top) / bounds.height) * 2 + 1,
    );
    this.ray.setFromCamera(this.pointer, this.camera);
    return this.ray.ray.intersectPlane(this.ground, new THREE.Vector3());
  }

  private select(id: string | null) {
    this.selected = id;
    this.callbacks.onSelect(id);
    this.updateSelection();
  }

  setPlacement(kind: PropKind | null) {
    this.invalidate();
    if (this.mode !== "build") return;
    if (this.ghost) {
      this.scene.remove(this.ghost);
      disposeObject(this.ghost);
      this.ghost = null;
    }
    this.placement = kind;
    this.grid.visible = this.mode === "build" && kind !== null;
    this.callbacks.onPlacement(kind);
    if (kind) {
      this.ghost = createProp(kind);
      this.ghost.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          for (const material of Array.isArray(object.material)
            ? object.material
            : [object.material]) {
            material.transparent = true;
            material.opacity = 0.4;
            material.depthWrite = false;
          }
          object.castShadow = false;
        }
      });
      this.ghost.position.set(0, 0.025, 4);
      this.scene.add(this.ghost);
    }
    this.canvas.style.cursor = kind ? "copy" : "grab";
  }

  previewPlacement(clientX: number, clientY: number) {
    if (!this.ghost || !this.placement) return;
    const point = this.project(clientX, clientY);
    if (!point) return;
    const prop = clampProp({
      id: "preview",
      kind: this.placement,
      x: Math.round(point.x * 2) / 2,
      z: Math.round(point.z * 2) / 2,
      rotation: this.ghost.rotation.y,
    });
    this.ghost.position.set(prop.x, 0.025, prop.z);
    this.invalidate();
  }

  placeAt(clientX: number, clientY: number) {
    const point = this.project(clientX, clientY);
    if (!point) return;
    this.placeWorld(point.x, point.z);
  }

  private placeWorld(x: number, z: number) {
    if (!this.placement) return;
    if (this.props.length >= MAX_PROPS) {
      this.callbacks.onNotice("full");
      this.setPlacement(null);
      return;
    }
    const prop = clampProp({
      id: `${this.placement}-added-${this.nextId++}`,
      kind: this.placement,
      x: Math.round(x * 2) / 2,
      z: Math.round(z * 2) / 2,
      rotation: this.ghost?.rotation.y ?? 0,
    });
    this.saveHistory();
    this.props.push(prop);
    this.rebuildProps();
    this.setPlacement(null);
    this.select(prop.id);
    this.emitLayout();
    this.callbacks.onNotice("placed");
    this.canvas.focus({ preventScroll: true });
  }

  rotateSelected() {
    if (this.mode !== "build") return;
    if (this.ghost) {
      this.invalidate();
      this.ghost.rotation.y += Math.PI / 2;
      return;
    }
    const prop = this.props.find((item) => item.id === this.selected);
    if (!prop) return;
    this.saveHistory();
    Object.assign(
      prop,
      clampProp({
        ...prop,
        rotation: (prop.rotation + Math.PI / 2) % (Math.PI * 2),
      }),
    );
    this.rebuildProps();
    this.updateSelection();
    this.emitLayout();
  }

  deleteSelected() {
    if (this.mode !== "build" || !this.selected) return;
    this.saveHistory();
    this.props = this.props.filter((item) => item.id !== this.selected);
    this.rebuildProps();
    this.select(null);
    this.emitLayout();
  }

  undo() {
    const previous = this.history.pop();
    if (!previous || this.mode !== "build") return;
    this.props = previous;
    this.rebuildProps();
    if (!this.props.some((item) => item.id === this.selected))
      this.select(null);
    else this.updateSelection();
    this.emitLayout();
  }

  resetLayout() {
    if (this.mode !== "build") return;
    this.saveHistory();
    this.props = newDefaultProps();
    this.setPlacement(null);
    this.rebuildProps();
    this.select("table-1");
    this.emitLayout();
    this.callbacks.onNotice("reset");
  }

  private collectOccluders() {
    this.occluders = [];
    this.occlusionFrame = 0;
    this.occlusionMaterials.clear();
    this.environment.traverse((object) => {
      if (object instanceof THREE.Mesh && object.userData.cameraOccluder) {
        this.occluders.push(object);
        for (const material of Array.isArray(object.material)
          ? object.material
          : [object.material])
          this.occlusionMaterials.set(material, {
            opacity: material.opacity,
            transparent: material.transparent,
            depthWrite: material.depthWrite,
          });
      }
    });
  }

  private revealRider() {
    if (this.occlusionFrame++ % 3 !== 0) return;
    const state = this.simulation.state;
    const blockers = new Set<THREE.Object3D>();
    // Cover the complete board, including a spinning nose/tail, rather than only its center.
    for (const dx of [-0.65, 0, 0.65])
      for (const dz of [-0.65, 0, 0.65]) {
        const origin = new THREE.Vector3(
          state.x + dx,
          state.y + BOARD_PIVOT + 0.04,
          state.z + dz,
        );
        const direction = this.camera.position.clone().sub(origin);
        this.cameraRay.set(origin, direction.clone().normalize());
        this.cameraRay.far = Math.max(0, direction.length() - 0.05);
        for (const hit of this.cameraRay.intersectObjects(
          this.occluders,
          false,
        ))
          blockers.add(hit.object);
      }
    const fadedMaterials = new Set<THREE.Material>();
    for (const object of this.occluders)
      if (blockers.has(object))
        for (const material of Array.isArray(object.material)
          ? object.material
          : [object.material])
          fadedMaterials.add(material);
    for (const [surface, original] of this.occlusionMaterials) {
      const faded = fadedMaterials.has(surface),
        transparent = faded || original.transparent;
      if (surface.transparent !== transparent) {
        surface.transparent = transparent;
        surface.needsUpdate = true;
      }
      surface.opacity = faded ? original.opacity * 0.06 : original.opacity;
      surface.depthWrite = faded ? false : original.depthWrite;
    }
    this.canvas.dataset.cameraFade = String(blockers.size);
  }

  setTheme(theme: ParkTheme) {
    if (theme === this.theme) return;
    this.theme = theme;
    this.scene.remove(this.environment);
    disposeObject(this.environment);
    this.environment = createEnvironment(theme);
    this.scene.add(this.environment);
    this.collectOccluders();
    this.applyLighting();
    this.updateProjection();
  }

  private applyLighting() {
    const theme = this.theme;
    const preset = lighting[theme];
    const plaza = theme === "plaza";
    const mapKind = plaza ? "plaza" : "room";
    if (plaza) this.plazaSky ??= createPlazaSky();
    let environmentMap = this.environmentMaps.get(mapKind);
    if (!environmentMap) {
      const generator = new THREE.PMREMGenerator(this.renderer);
      if (plaza && this.plazaSky) {
        environmentMap = generator.fromEquirectangular(this.plazaSky);
      } else {
        const room = new RoomEnvironment();
        environmentMap = generator.fromScene(room, 0.04);
        room.dispose();
      }
      generator.dispose();
      this.environmentMaps.set(mapKind, environmentMap);
    }
    this.scene.environment = environmentMap.texture;
    this.scene.environmentIntensity = plaza ? 0.68 : 0.45;
    this.renderer.toneMappingExposure = preset.exposure;
    this.sun.color.set(preset.sun);
    const [x, y, z] = preset.position;
    this.sun.position.set(x, y, z);
    this.sun.intensity = preset.direct;
    this.sun.shadow.radius = plaza ? 2.15 : 2;
    this.sun.shadow.normalBias = plaza ? 0.018 : 0.03;
    this.skylight.color.set(preset.fill);
    this.skylight.groundColor.set(plaza ? 0xb6aa97 : 0x87796b);
    this.skylight.intensity = preset.ambient;
    (this.scene.fog as THREE.Fog).color.set(preset.fog);
    this.scene.background = plaza ? this.plazaSky : new THREE.Color(preset.fog);
  }

  setMode(mode: ParkMode) {
    if (this.mode === mode) return;
    this.clearControls();
    this.paused = false;
    this.finishDrag(false);
    this.setPlacement(null);
    if (mode === "play") {
      this.buildPosition.copy(this.camera.position);
      this.buildTarget.copy(this.controls.target);
      this.resetSimulation();
      void this.audio.unlock();
    } else {
      this.camera.position.copy(this.buildPosition);
      this.controls.target.copy(this.buildTarget);
      this.resetSimulation();
      this.audio.rolling(0, false, false);
    }
    this.mode = mode;
    this.updateProjection();
    this.controls.enabled = mode === "build";
    this.grid.visible = false;
    this.selection.visible = mode === "build" && !!this.selected;
    this.canvas.style.cursor = mode === "play" ? "default" : "grab";
    this.canvas.focus({ preventScroll: true });
    this.lastTime = 0;
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) this.blur();
  }

  setSound(enabled: boolean) {
    this.audio.setEnabled(enabled);
  }
  resetBoard() {
    this.resetSimulation();
    this.clearControls();
    this.lastTime = 0;
    this.canvas.focus({ preventScroll: true });
  }
  private syncMovement() {
    for (const key of ["forward", "backward", "left", "right"] as const)
      this.keys[key] =
        !!this.touchKeys.get(key)?.size;
    for (const code of this.heldKeys) {
      const key = this.controlKey(code);
      if (key) this.keys[key] = true;
    }
  }
  private clearControls() {
    this.heldKeys.clear();
    this.touchKeys.clear();
    this.syncMovement();
  }
  private resetSimulation() {
    this.lastLanding = this.lastPopCount = this.telemetryTime = 0;
    this.lastGrinding = null;
    this.lastKmh = -1;
    this.landingVelocity = this.landingOffset = 0;
    const selected = this.props.find((prop) => prop.id === this.selected);
    const edge = selected?.kind === "ledge" || selected?.kind === "manualpad" || selected?.kind === "table";
    const rail = selected?.kind === "rail" || selected?.kind === "flatbar";
    if (selected && (edge || rail)) {
      const margin = PARK_CURB_WIDTH + BOARD_FOOTPRINT.halfLength + 0.1;
      // Start beside the obstacle, with a shallow approach across its line.
      for (const direction of [1, -1]) {
        const point = railPracticeSpawn(selected, direction);
        if (
          Math.abs(point.x) > PARK_SIZE.width / 2 - margin ||
          Math.abs(point.z) > PARK_SIZE.depth / 2 - margin
        )
          continue;
        this.simulation.reset(point);
        return;
      }
    }
    const launch =
      selected &&
      (selected.kind === "ramp" || selected.kind === "bank" ||
        selected.kind === "stairs" || selected.kind === "stairrail")
        ? selected
        : this.props.find((prop) => prop.kind === "stairrail");
    if (!launch) {
      this.simulation.reset();
      return;
    }
    const uphillFront = launch.kind === "ramp" || launch.kind === "bank";
    const runUp = uphillFront
      ? -DIMENSIONS[launch.kind].depth / 2 - 3
      : ACCESS_END + 1.5;
    const point = toWorld(launch, 0, runUp);
    this.simulation.reset({
      x: Math.max(
        -PARK_SIZE.width / 2 + 0.3,
        Math.min(PARK_SIZE.width / 2 - 0.3, point.x),
      ),
      z: Math.max(
        -PARK_SIZE.depth / 2 + 0.3,
        Math.min(PARK_SIZE.depth / 2 - 0.3, point.z),
      ),
      heading: launch.rotation + (uphillFront ? 0 : Math.PI),
    });
  }
  setControl(key: keyof SimulationInput, pressed: boolean, pointerId = 0) {
    if (this.paused) return;
    const pointers = this.touchKeys.get(key) ?? new Set<number>();
    if (pressed) pointers.add(pointerId);
    else pointers.delete(pointerId);
    this.touchKeys.set(key, pointers);
    this.syncMovement();
    if (pressed) void this.audio.unlock();
  }
  releasePointer(pointerId: number) {
    for (const pointers of this.touchKeys.values()) pointers.delete(pointerId);
    this.syncMovement();
  }
  jump(trick: "ollie" | "kickflip" | "heelflip" = "ollie") {
    if (this.mode !== "play" || this.paused) return;
    this.simulation.jump(trick);
    void this.audio.unlock();
  }

  private pointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || this.drag || this.paused) return;
    this.canvas.focus({ preventScroll: true });
    if (this.mode === "play") {
      void this.audio.unlock();
      return;
    }
    const point = this.project(event.clientX, event.clientY);
    if (!point) return;
    if (this.placement) {
      event.stopImmediatePropagation();
      this.placeWorld(point.x, point.z);
      return;
    }
    const handle = this.ray
      .intersectObject(this.selection, true)
      .find((hit) => hit.object.userData.action === "rotate");
    if (handle && this.selection.visible) {
      event.stopImmediatePropagation();
      this.rotateSelected();
      return;
    }
    const hit = this.ray.intersectObjects(
      [...this.propObjects.values()],
      true,
    )[0];
    if (!hit) {
      this.select(null);
      return;
    }
    let object: THREE.Object3D | null = hit.object;
    while (object && !object.userData.propId) object = object.parent;
    const prop = this.props.find((item) => item.id === object?.userData.propId);
    if (!prop) return;
    this.select(prop.id);
    this.controls.enabled = false;
    event.stopImmediatePropagation();
    this.drag = {
      id: prop.id,
      pointerId: event.pointerId,
      offsetX: prop.x - point.x,
      offsetZ: prop.z - point.z,
      before: clone(this.props),
      moved: false,
    };
    this.canvas.setPointerCapture(event.pointerId);
    this.canvas.style.cursor = "grabbing";
  };

  private pointerMove = (event: PointerEvent) => {
    if (this.mode !== "build") return;
    if (this.placement) {
      this.previewPlacement(event.clientX, event.clientY);
      return;
    }
    if (this.drag?.pointerId !== event.pointerId) return;
    const point = this.project(event.clientX, event.clientY);
    if (!point) return;
    const prop = this.props.find((item) => item.id === this.drag?.id);
    if (!prop) return;
    const next = clampProp({
      ...prop,
      x: point.x + this.drag.offsetX,
      z: point.z + this.drag.offsetZ,
    });
    if (next.x === prop.x && next.z === prop.z) return;
    this.invalidate();
    this.drag.moved = true;
    Object.assign(prop, next);
    this.propObjects.get(prop.id)?.position.set(prop.x, 0, prop.z);
    this.selection.position.set(prop.x, 0.018, prop.z);
  };

  private pointerUp = (event: PointerEvent) => {
    if (event.pointerId === this.drag?.pointerId)
      this.finishDrag(event.type === "pointerup");
  };

  // Track the grab offset continuously. Snap only on release and roll back
  // interrupted gestures without leaving a phantom edit in undo history.
  private finishDrag(commit: boolean) {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    const prop = this.props.find(item => item.id === drag.id);
    const before = drag.before.find(item => item.id === drag.id);
    if (drag.moved && prop && before) {
      const snapped = commit ? clampProp({
        ...prop, x: Math.round(prop.x * 2) / 2, z: Math.round(prop.z * 2) / 2,
      }) : before;
      Object.assign(prop, snapped);
      this.propObjects.get(prop.id)?.position.set(prop.x, 0, prop.z);
      this.selection.position.set(prop.x, 0.018, prop.z);
      this.invalidate();
      if (prop.x !== before.x || prop.z !== before.z) {
        this.saveHistory(drag.before);
        this.simulation.setProps(this.props);
        this.emitLayout();
      }
    }
    this.controls.enabled = this.mode === "build";
    this.canvas.style.cursor = this.placement ? "copy" : "grab";
    if (this.canvas.hasPointerCapture(drag.pointerId))
      this.canvas.releasePointerCapture(drag.pointerId);
  }

  private preventContext = (event: Event) => event.preventDefault();

  private keyDown = (event: KeyboardEvent) => {
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLSelectElement ||
      event.target instanceof HTMLTextAreaElement
    )
      return;
    if (document.activeElement !== this.canvas || this.paused) return;
    if (this.drag) {
      if (event.code === "Escape") this.finishDrag(false);
      return;
    }
    if (this.mode === "build") {
      if (event.code === "Escape") {
        this.setPlacement(null);
        return;
      }
      if (event.code === "KeyR" && !event.repeat) {
        event.preventDefault();
        this.rotateSelected();
      }
      if (["Delete", "Backspace"].includes(event.code)) {
        event.preventDefault();
        this.deleteSelected();
      }
      if (event.code === "KeyZ" && !event.repeat) {
        event.preventDefault();
        this.undo();
      }
      if (event.code === "Enter" && this.placement) {
        event.preventDefault();
        this.placeWorld(0, 4);
      }
      const movement: Record<string, [number, number]> = {
        ArrowLeft: [-0.5, 0],
        ArrowRight: [0.5, 0],
        ArrowUp: [0, -0.5],
        ArrowDown: [0, 0.5],
      };
      const move = movement[event.code],
        prop = this.props.find((item) => item.id === this.selected);
      if (move && prop) {
        event.preventDefault();
        this.saveHistory();
        Object.assign(
          prop,
          clampProp({ ...prop, x: prop.x + move[0], z: prop.z + move[1] }),
        );
        this.propObjects.get(prop.id)?.position.set(prop.x, 0, prop.z);
        this.simulation.setProps(this.props);
        this.updateSelection();
        this.emitLayout();
      }
      return;
    }
    const key = this.controlKey(event.code);
    if (key) {
      event.preventDefault();
      this.heldKeys.add(event.code);
      this.syncMovement();
      if (!event.repeat) void this.audio.unlock();
    }
    if (["Space", "KeyJ", "KeyK", "KeyR"].includes(event.code))
      event.preventDefault();
    if (event.repeat) return;
    if (event.code === "Space") {
      event.preventDefault();
      this.jump();
    }
    if (event.code === "KeyJ") {
      event.preventDefault();
      this.jump("kickflip");
    }
    if (event.code === "KeyK") {
      event.preventDefault();
      this.jump("heelflip");
    }
    if (event.code === "KeyR") {
      event.preventDefault();
      this.resetBoard();
    }
  };
  private controlKey(code: string): keyof SimulationInput | null {
    if (["KeyW", "ArrowUp"].includes(code)) return "forward";
    if (["KeyS", "ArrowDown"].includes(code)) return "backward";
    if (["KeyA", "ArrowLeft"].includes(code)) return "left";
    if (["KeyD", "ArrowRight"].includes(code)) return "right";
    return null;
  }
  private keyUp = (event: KeyboardEvent) => {
    const key = this.controlKey(event.code);
    if (key) {
      this.heldKeys.delete(event.code);
      this.syncMovement();
    }
  };
  private blur = () => {
    this.finishDrag(false);
    this.clearControls();
    this.audio.rolling(0, false, false);
  };
  private visibility = () => {
    this.blur();
    this.lastTime = 0;
    if (document.hidden) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.audio.suspend();
    } else if (!this.frame && !this.destroyed)
      this.frame = requestAnimationFrame(this.animate);
  };

  private animate = (time: number) => {
    if (this.destroyed) return;
    this.frame = requestAnimationFrame(this.animate);
    const firstFrame = this.lastTime === 0;
    // Keep the clock current, but freeze the camera, wheels and sound with the board.
    if (this.paused && !firstFrame && !this.dirty) {
      this.lastTime = time;
      return;
    }
    const dt = this.paused ? 0 : this.lastTime
      ? Math.min((time - this.lastTime) / 1000, 0.05)
      : 1 / 60;
    this.lastTime = time;
    const state = this.simulation.state;
    if (this.mode === "play") {
      if (!this.paused) this.simulation.step(dt, this.keys);
      if (state.popCount > this.lastPopCount) this.audio.pop();
      this.lastPopCount = state.popCount;
      if (state.landingCount !== this.lastLanding) {
        this.lastLanding = state.landingCount;
        const strength = Math.min(state.impactSpeed / 7, 1);
        this.audio.pop(true, 0.2 + 0.8 * strength);
        this.landingVelocity = -2.8 * strength;
      }
      if (state.grind && this.lastGrinding !== state.grind.propId)
        this.audio.pop(true);
      if (!this.paused) this.audio.rolling(state.speed, state.grounded, !!state.grind);
      this.lastGrinding = state.grind?.propId ?? null;
      const narrow = this.camera.aspect < 1;
      const reduce = this.reducedMotion.matches;
      const speedRatio = Math.min(Math.abs(state.speed) / 7.5, 1);
      const pace = this.followPace = firstFrame ? speedRatio :
        THREE.MathUtils.damp(this.followPace, speedRatio, 7, dt);
      const plaza = this.theme === "plaza";
      const side = narrow ? 1.62 : plaza ? 3 : 3.3;
      const followDistance = (narrow ? 5.2 : plaza ? 4.2 : 4.6) + (reduce ? 0 : 0.7 * pace);
      const turn = state.travelHeading - this.followHeading;
      const headingDelta = Math.atan2(Math.sin(turn), Math.cos(turn));
      // Exact critically damped spring, following the shortest arc across ±π.
      // Preserve angular velocity through direction changes, but never through reset.
      if (firstFrame) {
        this.followHeading = state.travelHeading;
        this.followVelocity = 0;
      } else if (!this.paused) {
        const rate = 11;
        const decay = Math.exp(-rate * dt);
        const impulse = this.followVelocity - rate * headingDelta;
        this.followHeading += headingDelta + (impulse * dt - headingDelta) * decay;
        this.followVelocity = (this.followVelocity - rate * impulse * dt) * decay;
      }
      if (reduce) {
        this.landingOffset = this.landingVelocity = 0;
      } else if (!this.paused) {
        const impulse = this.landingVelocity + 16 * this.landingOffset;
        const decay = Math.exp(-16 * dt);
        this.landingOffset = (this.landingOffset + impulse * dt) * decay;
        this.landingVelocity = (this.landingVelocity - 16 * impulse * dt) * decay;
      }
      const blend = firstFrame ? 1 : 1 - Math.exp(-7 * dt);
      this.followCenter.x += (state.x - this.followCenter.x) * blend;
      this.followCenter.y +=
        (Math.max(state.y, 0) - this.followCenter.y) * blend;
      this.followCenter.z += (state.z - this.followCenter.z) * blend;

      const x = Math.sin(this.followHeading),
        z = Math.cos(this.followHeading);
      this.camera.position.set(
        this.followCenter.x - x * followDistance - z * side,
        this.followCenter.y + (narrow ? 2.8 : plaza ? 2.12 : 2.3) + (reduce ? 0 : 0.16 * pace + this.landingOffset),
        this.followCenter.z - z * followDistance + x * side,
      );
      const lookAhead = 0.8 + (narrow ? 0.9 : 1.45) * pace;
      const targetHeight = THREE.MathUtils.lerp(
        state.y,
        this.followCenter.y,
        0.65,
      );
      this.followTarget.set(
        state.x + x * lookAhead,
        Math.max(targetHeight, 0.1) + (narrow ? 0.43 : 0.55),
        state.z + z * lookAhead,
      );
      const { position } = this.camera;
      const focusHeight = state.y + 0.5;
      let clearance = 0;
      for (const t of CAMERA_CLEARANCE_SAMPLES) {
        const x = THREE.MathUtils.lerp(state.x, position.x, t);
        const z = THREE.MathUtils.lerp(state.z, position.z, t);
        const top = this.simulation.surfaceAt(x, z).height;
        const sightline = THREE.MathUtils.lerp(focusHeight, position.y, t);
        clearance = Math.max(clearance, (top + 0.2 - sightline) / t);
      }
      this.followLift = firstFrame
        ? clearance
        : Math.max(clearance, this.followLift * Math.exp(-7 * dt));
      position.y += this.followLift;
      this.camera.lookAt(this.followTarget);
    } else {
      this.controls.enableDamping = !this.reducedMotion.matches;
      this.controls.dampingFactor = 1 - Math.pow(0.88, 60 * dt);
      this.controls.update();
      // Still renders occasionally for asynchronously loaded surface maps.
      if (!firstFrame && !this.dirty && time - this.lastDraw < 500) return;
    }
    this.dirty = false;
    this.lastDraw = time;
    this.boardRoot.position.set(state.x, state.y, state.z);
    this.boardRoot.rotation.set(state.pitch, state.heading, state.roll, "YXZ");
    this.flipPivot.rotation.z = state.flipAngle;
    const { deckPivot, trucks } = this.boardModel.userData;
    const lean = state.carve * Math.min(1, Math.abs(state.speed) / 2) * Math.sign(state.speed);
    deckPivot.rotation.z = -lean * 0.12;
    trucks[0].rotation.y = lean * MAX_TRUCK_ANGLE;
    trucks[1].rotation.y = Math.PI - lean * MAX_TRUCK_ANGLE;
    const ground = this.simulation.surfaceAt(state.x, state.z);
    const proximity = state.y - ground.height;
    const shadow = this.boardContactShadow;
    shadow.visible = proximity >= -0.02;
    shadow.position.set(state.x, ground.height + 0.006, state.z);
    shadow.quaternion.setFromUnitVectors(
      this.planeNormal,
      this.groundNormal
        .set(-ground.gradientX, 1, -ground.gradientZ)
        .normalize(),
    );
    shadow.rotateZ(-state.heading);
    shadow.scale.setScalar(1 + Math.max(0, proximity) * 0.5);
    const contactOpacity = this.theme === "plaza" ? 0.38 : 0.48;
    shadow.material.opacity = contactOpacity * Math.exp(-Math.max(0, proximity) * 1.75);
    // A 180 can reverse the signed board speed without reversing freely spinning wheels.
    this.wheelSpeed = firstFrame
      ? state.speed
      : THREE.MathUtils.damp(
          this.wheelSpeed,
          state.grounded ? state.speed : 0,
          state.grounded ? 35 : 0.5,
          dt,
        );
    for (const wheel of this.boardWheels)
      wheel.rotation.x +=
        (wheel.userData.spinDirection * this.wheelSpeed * dt) /
        SKATEBOARD.wheelRadius;
    this.revealRider();
    this.renderer.render(this.scene, this.camera);
    if (this.mode === "play" && (firstFrame || time - this.telemetryTime >= 50)) {
      this.telemetryTime = time;
      this.canvas.dataset.playerX = state.x.toFixed(2);
      this.canvas.dataset.playerZ = state.z.toFixed(2);
      this.canvas.dataset.playerY = state.y.toFixed(2);
      this.canvas.dataset.grounded = String(state.grounded);
      this.canvas.dataset.grind = state.grind?.propId ?? "";
      this.canvas.dataset.speed = state.speed.toFixed(2);
      this.canvas.dataset.action = state.trickName;
      this.canvas.dataset.flip = state.flipAngle.toFixed(2);
      this.canvas.dataset.pitch = state.pitch.toFixed(2);
      this.canvas.dataset.heading = state.heading.toFixed(2);
      this.canvas.dataset.travelHeading = state.travelHeading.toFixed(2);
      const kmh = Math.round(Math.abs(state.speed) * 3.6);
      const action = state.trickTime > 0 ? state.trickName : "";
      if (kmh !== this.lastKmh || action !== this.lastAction) {
        this.callbacks.onTelemetry({ kmh, action });
        this.lastKmh = kmh;
        this.lastAction = action;
      }
    }
  };

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.controls.removeEventListener("change", this.invalidate);
    this.controls.dispose();
    this.audio.destroy();
    this.canvas.removeEventListener("blur", this.blur);
    this.canvas.removeEventListener("pointerdown", this.pointerDown, true);
    this.canvas.removeEventListener("pointermove", this.pointerMove);
    this.canvas.removeEventListener("pointerup", this.pointerUp);
    this.canvas.removeEventListener("pointercancel", this.pointerUp);
    this.canvas.removeEventListener("lostpointercapture", this.pointerUp);
    this.canvas.removeEventListener("contextmenu", this.preventContext);
    window.removeEventListener("keydown", this.keyDown);
    window.removeEventListener("keyup", this.keyUp);
    window.removeEventListener("blur", this.blur);
    document.removeEventListener("visibilitychange", this.visibility);
    this.plazaSky?.dispose();
    this.environmentMaps.forEach(map => map.dispose());
    disposeObject(this.scene);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
