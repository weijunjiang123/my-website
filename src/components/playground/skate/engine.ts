import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  createEnvironment,
  createProp,
  createSkateboard,
  disposeObject,
} from "./models";
import { SkateSimulation, type SimulationInput } from "./physics";
import { SkateAudio } from "./audio";
import { createThumbnails } from "./thumbnails";
import {
  DIMENSIONS,
  PARK_SIZE,
  MAX_PROPS,
  ACCESS_END,
  toWorld,
  clampProp,
  newDefaultProps,
  type ParkMode,
  type ParkProp,
  type ParkTheme,
  type PropKind,
} from "./types";

export type Telemetry = {
  x: number;
  z: number;
  y: number;
  speed: number;
  grounded: boolean;
  action: string;
  grinding: boolean;
  labelX: number;
  labelY: number;
};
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

export class SkateEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.1, 140);
  private controls: OrbitControls;
  private environment: THREE.Group;
  private propObjects = new Map<string, THREE.Group>();
  private boardRoot = new THREE.Group();
  private flipPivot = new THREE.Group();
  private boardModel: THREE.Group;
  private boardWheels: THREE.Group[];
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
  private keyboardKeys = input();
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
  private environmentMap: THREE.WebGLRenderTarget;
  private occluders: THREE.Mesh[] = [];
  private occlusionMaterials = new Map<
    THREE.Material,
    { opacity: number; transparent: boolean; depthWrite: boolean }
  >();
  private cameraRay = new THREE.Raycaster();
  private occlusionFrame = 0;
  private drag: {
    id: string;
    offsetX: number;
    offsetZ: number;
    before: ParkProp[];
    moved: boolean;
  } | null = null;
  private buildPosition = new THREE.Vector3(25, 22, 29);
  private buildTarget = new THREE.Vector3(0, 0, 0);
  private followHeading = 0;
  private followCenter = new THREE.Vector3();
  private followTarget = new THREE.Vector3();
  private lastGrounded = true;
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
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environmentMap = pmrem.fromScene(room, 0.04);
    this.scene.environment = this.environmentMap.texture;
    this.scene.environmentIntensity = 0.45;
    room.dispose();
    pmrem.dispose();
    this.scene.background = new THREE.Color(0xf7f7f5);
    this.scene.fog = new THREE.Fog(0xf7f7f5, 48, 100);
    this.scene.add(new THREE.HemisphereLight(0xe8efff, 0xb8aaa0, 1.55));
    const sun = new THREE.DirectionalLight(0xffefd9, 2.6);
    sun.position.set(-11, 20, 9);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(compact ? 1024 : 2048);
    Object.assign(sun.shadow.camera, {
      left: -32,
      right: 32,
      top: 32,
      bottom: -32,
      near: 0.5,
      far: 65,
    });
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.035;
    sun.shadow.radius = 3;
    this.scene.add(sun);
    this.environment = createEnvironment(this.theme);
    this.scene.add(this.environment);
    this.collectOccluders();
    this.camera.position.copy(this.buildPosition);
    this.camera.lookAt(this.buildTarget);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.copy(this.buildTarget);
    this.controls.enableDamping = true;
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
        opacity: 0.3,
        depthWrite: false,
      }),
    );
    this.scene.add(this.grid);
    this.scene.add(this.selection);
    this.boardModel = createSkateboard();
    this.boardWheels = (this.boardModel.userData.wheels as THREE.Group[]) ?? [];
    this.boardModel.position.y = -0.25;
    this.flipPivot.position.y = 0.25;
    this.flipPivot.add(this.boardModel);
    this.boardRoot.add(this.flipPivot);
    this.scene.add(this.boardRoot);
    this.rebuildProps();
    this.updateSelection();
    this.callbacks.onSelect(this.selected);
    this.emitLayout();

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

  private emitLayout() {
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

  private resize = () => {
    if (this.destroyed) return;
    const bounds = this.canvas.parentElement!.getBoundingClientRect();
    const width = Math.max(1, bounds.width),
      height = Math.max(1, bounds.height);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.fov = this.mode === "play" && this.camera.aspect < 1 ? 46 : 40;
    this.camera.updateProjectionMatrix();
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
    if (this.mode !== "build") return;
    if (this.ghost) {
      this.scene.remove(this.ghost);
      disposeObject(this.ghost);
      this.ghost = null;
    }
    this.placement = kind;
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
          state.y + 0.25,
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
    const background =
      theme === "warehouse"
        ? 0xe8e9ed
        : theme === "rooftop"
          ? 0xeee7e2
          : 0xf7f7f5;
    this.scene.background = new THREE.Color(background);
    if (this.scene.fog instanceof THREE.Fog)
      this.scene.fog.color.set(background);
  }

  setMode(mode: ParkMode) {
    if (this.mode === mode) return;
    this.clearControls();
    this.drag = null;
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
    this.camera.fov = mode === "play" && this.camera.aspect < 1 ? 46 : 40;
    this.camera.updateProjectionMatrix();
    this.controls.enabled = mode === "build";
    this.grid.visible = mode === "build";
    this.selection.visible = mode === "build" && !!this.selected;
    this.canvas.style.cursor = mode === "play" ? "default" : "grab";
    this.canvas.focus({ preventScroll: true });
    this.lastTime = 0;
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
        this.keyboardKeys[key] || !!this.touchKeys.get(key)?.size;
  }
  private clearControls() {
    this.keyboardKeys = input();
    this.touchKeys.clear();
    this.syncMovement();
  }
  private resetSimulation() {
    const launch =
      this.props.find(
        (prop) =>
          prop.id === this.selected &&
          (prop.kind === "stairs" || prop.kind === "stairrail"),
      ) ?? this.props.find((prop) => prop.kind === "stairrail");
    if (!launch) {
      this.simulation.reset();
      return;
    }
    const point = toWorld(launch, 0, ACCESS_END + 1.5);
    this.simulation.reset({
      x: Math.max(
        -PARK_SIZE.width / 2 + 0.3,
        Math.min(PARK_SIZE.width / 2 - 0.3, point.x),
      ),
      z: Math.max(
        -PARK_SIZE.depth / 2 + 0.3,
        Math.min(PARK_SIZE.depth / 2 - 0.3, point.z),
      ),
      heading: launch.rotation + Math.PI,
    });
  }
  setControl(key: keyof SimulationInput, pressed: boolean, pointerId = 0) {
    const pointers = this.touchKeys.get(key) ?? new Set<number>();
    if (pressed) pointers.add(pointerId);
    else pointers.delete(pointerId);
    this.touchKeys.set(key, pointers);
    this.syncMovement();
    if (pressed) void this.audio.unlock();
  }
  jump(trick: "ollie" | "kickflip" | "heelflip" = "ollie") {
    if (this.mode !== "play") return;
    const wasGrounded = this.simulation.state.grounded;
    this.simulation.jump(trick);
    if (wasGrounded && !this.simulation.state.grounded) this.audio.pop();
    void this.audio.unlock();
  }

  private pointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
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
    if (!this.drag) return;
    const point = this.project(event.clientX, event.clientY);
    if (!point) return;
    const prop = this.props.find((item) => item.id === this.drag?.id);
    if (!prop) return;
    const next = clampProp({
      ...prop,
      x: Math.round((point.x + this.drag.offsetX) * 2) / 2,
      z: Math.round((point.z + this.drag.offsetZ) * 2) / 2,
    });
    if (next.x === prop.x && next.z === prop.z) return;
    this.drag.moved = true;
    Object.assign(prop, next);
    this.propObjects.get(prop.id)?.position.set(prop.x, 0, prop.z);
    this.selection.position.set(prop.x, 0.018, prop.z);
  };

  private pointerUp = (event: PointerEvent) => {
    if (this.drag?.moved) {
      this.saveHistory(this.drag.before);
      this.simulation.setProps(this.props);
      this.emitLayout();
    }
    this.drag = null;
    this.controls.enabled = this.mode === "build";
    this.canvas.style.cursor =
      this.mode === "play" ? "default" : this.placement ? "copy" : "grab";
    if (this.canvas.hasPointerCapture(event.pointerId))
      this.canvas.releasePointerCapture(event.pointerId);
  };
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
    if (document.activeElement !== this.canvas) return;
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
      this.keyboardKeys[key] = true;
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
      this.keyboardKeys[key] = false;
      this.syncMovement();
    }
  };
  private blur = () => {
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
    const dt = this.lastTime
      ? Math.min((time - this.lastTime) / 1000, 0.05)
      : 1 / 60;
    this.lastTime = time;
    const state = this.simulation.state;
    if (this.mode === "play") {
      this.simulation.step(dt, this.keys);
      if (!this.lastGrounded && state.grounded) {
        this.audio.pop(true);
      }
      if (state.grind && this.lastGrinding !== state.grind.propId)
        this.audio.pop(true);
      this.audio.rolling(state.speed, state.grounded, !!state.grind);
      this.lastGrounded = state.grounded;
      this.lastGrinding = state.grind?.propId ?? null;
      const narrow = this.camera.aspect < 1;
      const side = narrow ? 1.6 : 4.2;
      const followDistance = narrow ? 6.6 : 5.5;
      const turn = state.travelHeading - this.followHeading;
      const headingDelta = Math.atan2(Math.sin(turn), Math.cos(turn));
      this.followHeading = firstFrame
        ? state.travelHeading
        : this.followHeading + headingDelta * (1 - Math.exp(-4.5 * dt));
      const blend = firstFrame ? 1 : 1 - Math.exp(-7 * dt);
      this.followCenter.x += (state.x - this.followCenter.x) * blend;
      this.followCenter.y +=
        (Math.max(state.y, 0) - this.followCenter.y) * blend;
      this.followCenter.z += (state.z - this.followCenter.z) * blend;

      const x = Math.sin(this.followHeading),
        z = Math.cos(this.followHeading);
      this.camera.position.set(
        this.followCenter.x - x * followDistance - z * side,
        this.followCenter.y + 3.9,
        this.followCenter.z - z * followDistance + x * side,
      );
      const lookAhead = narrow ? 1.05 : 1.7;
      this.followTarget.set(
        state.x + x * lookAhead,
        Math.max(state.y, 0.1) + 0.3,
        state.z + z * lookAhead,
      );
      this.camera.lookAt(this.followTarget);
    } else this.controls.update();
    this.boardRoot.position.set(state.x, state.y, state.z);
    this.boardRoot.rotation.set(state.pitch, state.heading, state.roll, "YXZ");
    this.flipPivot.rotation.z = state.flipAngle;
    for (const wheel of this.boardWheels)
      wheel.rotation.x += (state.speed * dt) / 0.075;
    this.revealRider();
    this.renderer.render(this.scene, this.camera);
    if (time - this.telemetryTime > 80) {
      this.telemetryTime = time;
      const label = new THREE.Vector3(state.x, state.y + 0.86, state.z).project(
        this.camera,
      );
      const bounds = this.canvas.getBoundingClientRect();
      this.canvas.dataset.playerX = state.x.toFixed(2);
      this.canvas.dataset.playerZ = state.z.toFixed(2);
      this.canvas.dataset.playerY = state.y.toFixed(2);
      this.canvas.dataset.grounded = String(state.grounded);
      this.canvas.dataset.grind = state.grind?.propId ?? "";
      this.canvas.dataset.speed = state.speed.toFixed(2);
      this.canvas.dataset.action = state.trickName;
      this.canvas.dataset.flip = state.flipAngle.toFixed(2);
      this.canvas.dataset.heading = state.heading.toFixed(2);
      this.canvas.dataset.travelHeading = state.travelHeading.toFixed(2);
      this.callbacks.onTelemetry({
        x: state.x,
        z: state.z,
        y: state.y,
        speed: state.speed,
        grounded: state.grounded,
        action: state.trickTime > 0 ? state.trickName : "",
        grinding: !!state.grind,
        labelX: ((label.x + 1) / 2) * bounds.width,
        labelY: ((1 - label.y) / 2) * bounds.height,
      });
    }
  };

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.audio.destroy();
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
    this.environmentMap.dispose();
    disposeObject(this.scene);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
