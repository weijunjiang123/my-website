import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import {
  ArrowUpRight,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  CornerUpLeft,
  Maximize,
  Minimize,
  RotateCcw,
  RotateCw,
  Trash2,
  Volume2,
  VolumeX,
  CircleHelp,
  X,
} from "lucide-react";
import type { SkateEngine, Telemetry } from "./skate/engine";
import type { SimulationInput, Trick } from "./skate/physics";
import {
  newDefaultProps,
  PROP_KINDS,
  type ParkMode,
  type ParkProp,
  type ParkTheme,
  type PropKind,
} from "./skate/types";
import { skateCopy } from "./skate/copy";
import "./SkatePark.css";

const THEMES: ParkTheme[] = ["plaza", "warehouse", "rooftop"];
const EMPTY: Telemetry = { kmh: 0, action: "" };
type Locale = "en" | "zh";
type TouchAction = keyof SimulationInput | Trick;
type TouchPress = {
  pad: Element;
  button: HTMLButtonElement | null;
  trickUsed: boolean;
};

export default function SkatePark({ lang }: { lang: Locale }) {
  const t = skateCopy[lang];
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<SkateEngine | null>(null);
  const touchControls = useRef<HTMLDivElement>(null);
  const presses = useRef(new Map<number, TouchPress>());
  const [mode, setMode] = useState<ParkMode>("build");
  const [immersive, setImmersive] = useState(false);
  const [theme, setTheme] = useState<ParkTheme>("plaza");
  const [props, setProps] = useState<ParkProp[]>(newDefaultProps);
  const [selected, setSelected] = useState<string | null>("table-1");
  const [placement, setPlacement] = useState<PropKind | null>(null);
  const [thumbnails, setThumbnails] = useState<
    Partial<Record<PropKind, string>>
  >({});
  const [canUndo, setCanUndo] = useState(false);
  const [ready, setReady] = useState(false);
  const [touch, setTouch] = useState(false);
  const [physicsReady, setPhysicsReady] = useState(false);
  const [error, setError] = useState(false);
  const [sound, setSound] = useState(true);
  const [notice, setNotice] = useState("");
  const [telemetry, setTelemetry] = useState(EMPTY);
  const [hasFocus, setHasFocus] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const releaseTouch = useCallback((pointerId: number) => {
    const active = presses.current;
    const button = active.get(pointerId)?.button;
    active.delete(pointerId);
    if (button && !Array.from(active.values()).some(press => press.button === button))
      delete button.dataset.held;
    engine.current?.releasePointer(pointerId);
  }, []);

  const clearTouches = useCallback(() => {
    for (const pointerId of presses.current.keys()) releaseTouch(pointerId);
  }, [releaseTouch]);

  useEffect(() => {
    let stopped = false;
    const touchScreen = window.matchMedia("(any-pointer: coarse)").matches;
    setTouch(touchScreen);
    const endPointer = (event: globalThis.PointerEvent) => releaseTouch(event.pointerId);
    const onVisibility = () => { if (document.hidden) clearTouches(); };
    window.addEventListener("pointerup", endPointer);
    window.addEventListener("pointercancel", endPointer);
    window.addEventListener("blur", clearTouches);
    document.addEventListener("visibilitychange", onVisibility);
    const initialise = async () => {
      try {
        const { SkateEngine, prepareSkatePhysics } =
          await import("./skate/engine");
        if (stopped || !canvas.current) return;
        const instance = new SkateEngine(canvas.current, {
          onLayout: (items, undo) => {
            setProps(items);
            setCanUndo(undo);
          },
          onSelect: setSelected,
          onPlacement: setPlacement,
          onTelemetry: setTelemetry,
          onReady: (thumbs) => {
            setThumbnails(thumbs);
            setReady(true);
          },
          onNotice: (value) => {
            setNotice(
              value === "full"
                ? t.full
                : value === "placed"
                  ? t.placed
                  : t.restored,
            );
            if (noticeTimer.current) clearTimeout(noticeTimer.current);
            noticeTimer.current = setTimeout(() => setNotice(""), 2400);
          },
        });
        if (stopped) instance.destroy();
        else {
          engine.current = instance;
          await prepareSkatePhysics(touchScreen);
          if (!stopped) setPhysicsReady(true);
        }
      } catch (cause) {
        console.error("Skatepark could not start", cause);
        if (!stopped) setError(true);
      }
    };
    void initialise();
    return () => {
      stopped = true;
      clearTouches();
      engine.current?.destroy();
      engine.current = null;
      window.removeEventListener("pointerup", endPointer);
      window.removeEventListener("pointercancel", endPointer);
      window.removeEventListener("blur", clearTouches);
      document.removeEventListener("visibilitychange", onVisibility);
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, [clearTouches, releaseTouch, t.full, t.placed, t.restored]);

  useEffect(() => {
    const controls = touchControls.current;
    if (mode !== "play" || !touch || !controls) return;
    const preventButtonSelection = (event: Event) => event.preventDefault();
    // Pointer events still drive the game. Cancel WebKit's native touch gesture
    // so a held button does not start text selection or show the callout.
    controls.addEventListener("touchstart", preventButtonSelection, { passive: false });
    controls.addEventListener("selectstart", preventButtonSelection);
    return () => {
      controls.removeEventListener("touchstart", preventButtonSelection);
      controls.removeEventListener("selectstart", preventButtonSelection);
    };
  }, [mode, touch]);

  function showHelp(open: boolean) {
    clearTouches();
    engine.current?.setPaused(open);
    setHelpOpen(open);
    if (!open) canvas.current?.focus({ preventScroll: true });
  }

  function switchMode() {
    if (!ready || !physicsReady) return;
    const next = mode === "build" ? "play" : "build";
    clearTouches();
    engine.current?.setMode(next);
    setMode(next);
    setTelemetry(EMPTY);
    if (next === "build") setImmersive(false);
    setHasFocus(true);
    setNotice("");
    setHelpOpen(false);
  }
  function toggleImmersive() {
    if (!ready || !physicsReady) return;
    clearTouches();
    if (mode === "build") switchMode();
    if (helpOpen) showHelp(false);
    setImmersive(!immersive);
    canvas.current?.focus({ preventScroll: true });
  }
  function choose(kind: PropKind) {
    engine.current?.setPlacement(placement === kind ? null : kind);
    canvas.current?.focus({ preventScroll: true });
  }
  function touchJump(trick: Trick) {
    engine.current?.jump(trick);
    canvas.current?.focus({ preventScroll: true });
  }
  function updateTouch(pointerId: number, target: Element | null) {
    const press = presses.current.get(pointerId);
    if (!press) return;
    const candidate = target?.closest<HTMLButtonElement>("button[data-control]");
    const button = candidate && press.pad.contains(candidate) ? candidate : null;
    if (press.button === button) return;
    releaseTouch(pointerId);
    press.button = button;
    presses.current.set(pointerId, press);
    if (!button) return;
    button.dataset.held = "";
    const action = button.dataset.control as TouchAction;
    if (action === "ollie" || action === "kickflip" || action === "heelflip") {
      if (!press.trickUsed) touchJump(action);
      press.trickUsed = true;
    } else engine.current?.setControl(action, true, pointerId);
  }

  function startTouch(event: PointerEvent<HTMLDivElement>) {
    if (helpOpen || event.button !== 0 || !(event.target instanceof Element)) return;
    const pad = event.target.closest("[data-pad]");
    if (!pad || !event.target.closest("button[data-control]")) return;
    event.preventDefault();
    presses.current.set(event.pointerId, { pad, button: null, trickUsed: false });
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Window release handlers cover a pointer Safari could not capture.
    }
    updateTouch(event.pointerId, event.target);
  }
  const activeProp = props.find((prop) => prop.id === selected);
  const preparingTouch = touch && ready && !physicsReady && !error;

  return (
    <div
      className={`skate-app is-${mode}${immersive ? " is-immersive" : ""}`}
      data-mode={mode}
      data-prop-count={props.length}
      data-theme={theme}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        if (helpOpen) {
          showHelp(false);
        } else if (immersive) toggleImmersive();
      }}
    >
      <div className="skate-toolbar">
        <h1>
          {t.title}
          <span aria-hidden="true">.</span>
        </h1>
        <label className="skate-scene-label">
          <span className="skate-sr-only">{t.scene}</span>
          <select
            aria-label={t.scene}
            value={theme}
            disabled={!ready}
            onChange={(event) => {
              const next = event.currentTarget.value as ParkTheme;
              setTheme(next);
              engine.current?.setTheme(next);
              canvas.current?.focus({ preventScroll: true });
            }}
          >
            {THEMES.map((value) => (
              <option key={value} value={value}>
                {t.scenes[value]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={`skate-mode-button${mode === "play" ? " is-outline" : ""}`}
          disabled={!ready || !physicsReady}
          aria-busy={preparingTouch}
          onClick={switchMode}
        >
          {mode === "play" ? t.build : preparingTouch ? t.loadingPhysics : t.start}
          {mode === "build" && <ArrowUpRight size={19} aria-hidden="true" />}
        </button>
      </div>
      <div className="skate-workspace">
        {mode === "build" && (
          <aside className="skate-prop-library" aria-label={t.props}>
            <div className="skate-library-heading">
              <h2>{t.props}</h2>
              <div>
                <button
                  type="button"
                  title={t.undo}
                  aria-label={t.undo}
                  disabled={!canUndo}
                  onClick={() => {
                    engine.current?.undo();
                    canvas.current?.focus({ preventScroll: true });
                  }}
                >
                  <CornerUpLeft size={17} />
                </button>
                <button
                  type="button"
                  title={t.reset}
                  aria-label={t.reset}
                  disabled={!ready}
                  onClick={() => {
                    engine.current?.resetLayout();
                    canvas.current?.focus({ preventScroll: true });
                  }}
                >
                  <RotateCcw size={16} />
                </button>
              </div>
            </div>
            <div className="skate-prop-grid">
              {PROP_KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  className={`skate-prop-card${placement === kind ? " is-active" : ""}`}
                  draggable={ready}
                  disabled={!ready}
                  aria-pressed={placement === kind}
                  aria-label={`${lang === "zh" ? "放置" : "Place"}${lang === "zh" ? "" : " "}${t.kinds[kind]}`}
                  onClick={() => choose(kind)}
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/plain", kind);
                    event.dataTransfer.effectAllowed = "copy";
                    engine.current?.setPlacement(kind);
                  }}
                  onDragEnd={() => engine.current?.setPlacement(null)}
                >
                  <span className="skate-prop-preview">
                    {thumbnails[kind] && (
                      <img
                        src={thumbnails[kind]}
                        alt=""
                        draggable={false}
                        width="240"
                        height="170"
                      />
                    )}
                  </span>
                  <span>{t.kinds[kind]}</span>
                </button>
              ))}
            </div>
            <p className="skate-library-hint">{t.tapPlace}</p>
          </aside>
        )}
        <div
          className="skate-viewport"
          onDragOver={(event) => {
            if (mode === "build") {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
              engine.current?.previewPlacement(event.clientX, event.clientY);
            }
          }}
          onDrop={(event) => {
            event.preventDefault();
            if (
              mode === "build" &&
              PROP_KINDS.includes(
                event.dataTransfer.getData("text/plain") as PropKind,
              )
            )
              engine.current?.placeAt(event.clientX, event.clientY);
          }}
        >
          <canvas
            ref={canvas}
            className="skate-canvas"
            tabIndex={0}
            role="application"
            aria-label={t.canvas}
            aria-describedby="skate-instructions"
            onFocus={() => setHasFocus(true)}
            onBlur={() => setHasFocus(false)}
          />
          {!ready && !error && (
            <div className="skate-loading" role="status">
              <span className="skate-loading-wheel" aria-hidden="true" />
              {t.loading}
            </div>
          )}
          {error && (
            <div className="skate-error" role="alert">
              <p>{t.error}</p>
              <button
                type="button"
                className="play-button"
                onClick={() => window.location.reload()}
              >
                {t.retry}
              </button>
            </div>
          )}
          {ready && placement && (
            <div className="skate-placement-hint">
              <span>
                {t.kinds[placement]} · {t.placing}
              </span>
              <button
                type="button"
                aria-label={lang === "zh" ? "取消放置" : "Cancel placement"}
                onClick={() => engine.current?.setPlacement(null)}
              >
                <X size={16} />
              </button>
            </div>
          )}
          {ready && mode === "build" && activeProp && !placement && (
            <div className="skate-selection-tools">
              <span>{t.kinds[activeProp.kind]}</span>
              {(activeProp.kind === "stairs" ||
                activeProp.kind === "stairrail") && (
                <span className="skate-approach-note">{t.approach}</span>
              )}
              <button
                type="button"
                title={t.rotate}
                aria-label={t.rotate}
                onClick={() => {
                  engine.current?.rotateSelected();
                  canvas.current?.focus({ preventScroll: true });
                }}
              >
                <RotateCw size={17} />
              </button>
              <button
                type="button"
                title={t.remove}
                aria-label={t.remove}
                onClick={() => {
                  engine.current?.deleteSelected();
                  canvas.current?.focus({ preventScroll: true });
                }}
              >
                <Trash2 size={16} />
              </button>
            </div>
          )}
          {mode === "play" && (
            <div className="skate-ride-hud">
              <div className="skate-speed">
                <strong>{telemetry.kmh}</strong>
                <span>km/h</span>
              </div>
              {telemetry.action && (
                <span className="skate-trick" role="status">
                  {telemetry.action}
                </span>
              )}
            </div>
          )}
          {immersive && (
            <div className="skate-immersive-actions">
              <button
                type="button"
                aria-label={t.respawn}
                onClick={() => {
                  clearTouches();
                  engine.current?.resetBoard();
                }}
              >
                <RotateCcw size={18} aria-hidden="true" />
              </button>
              <button type="button" aria-label={t.exitImmersive} aria-keyshortcuts="Escape" onClick={toggleImmersive}>
                <Minimize size={17} aria-hidden="true" />
                <span>{t.exitImmersive}</span>
                {!touch && <kbd aria-hidden="true">Esc</kbd>}
              </button>
            </div>
          )}
          {mode === "play" && !hasFocus && !helpOpen && (
            <button
              type="button"
              className="skate-focus-hint"
              onClick={() => canvas.current?.focus()}
            >
              {t.focus}
            </button>
          )}
          {notice && (
            <div className="skate-notice" role="status">
              {notice}
            </div>
          )}
          {helpOpen && (
            <section className="skate-help" aria-label={t.help} id="skate-help">
              <div>
                <strong>{t.help} · {t.paused}</strong>
                <button
                  type="button"
                  aria-label={lang === "zh" ? "关闭按键说明" : "Close controls"}
                  autoFocus
                  onClick={() => showHelp(false)}
                >
                  <X size={16} />
                </button>
              </div>
              {t.helpLines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </section>
          )}
        </div>
        {mode === "play" && (
          <div
            inert={helpOpen}
            ref={touchControls}
            className="skate-touch-controls"
            role="group"
            onContextMenu={(event) => event.preventDefault()}
            onPointerDown={startTouch}
            onPointerMove={(event) => {
              if (presses.current.has(event.pointerId))
                updateTouch(event.pointerId, document.elementFromPoint(event.clientX, event.clientY));
            }}
            onLostPointerCapture={(event) => releaseTouch(event.pointerId)}
            aria-label={
              lang === "zh" ? "触屏滑板操作" : "Touch skate controls"
            }
          >
            <div className="skate-dpad" data-pad>
              {(
                [
                  ["left", t.left, ArrowLeft],
                  ["backward", t.backward, ArrowDown],
                  ["right", t.right, ArrowRight],
                ] as const
              ).map(([key, label, Icon]) => (
                <button
                  type="button"
                  key={key}
                  aria-label={label}
                  data-control={key}
                >
                  <Icon size={20} />
                </button>
              ))}
            </div>
            <div className="skate-touch-tricks" data-pad>
              <button
                type="button"
                className="skate-touch-push"
                data-control="forward"
              >
                {t.push}
              </button>
              <button
                type="button"
                data-control="kickflip"
                onClick={(event) => {
                  if (event.detail === 0) touchJump("kickflip");
                }}
              >
                Kickflip
              </button>
              <button
                type="button"
                data-control="heelflip"
                onClick={(event) => {
                  if (event.detail === 0) touchJump("heelflip");
                }}
              >
                Heelflip
              </button>
              <button
                type="button"
                className="skate-touch-jump"
                data-control="ollie"
                onClick={(event) => {
                  if (event.detail === 0) touchJump("ollie");
                }}
              >
                {t.jump}
              </button>
            </div>
          </div>
        )}
      </div>
      <footer className="skate-controls-footer">
        <div id="skate-instructions" className="skate-instructions">
          {mode === "build" ? (
            <>
              <span className="skate-build-keyboard-hint">{t.buildHint}</span>
              <span className="skate-build-touch-hint">{t.tapPlace}</span>
              <span className="skate-orbit-hint">{t.orbitHint}</span>
            </>
          ) : (
            <>
              <span className="skate-touch-hint">{t.touchHint}</span>
              <span>
                <kbd>W A S D</kbd> {t.move}
              </span>
              <span>
                <kbd>SPACE</kbd> {t.jump}
              </span>
              <span>
                <kbd>J</kbd> Kickflip
              </span>
              <span>
                <kbd>K</kbd> Heelflip
              </span>
              <button
                type="button"
                onClick={() => {
                  clearTouches();
                  engine.current?.resetBoard();
                }}
              >
                <kbd>R</kbd> {t.respawn}
              </button>
            </>
          )}
        </div>
        <div className="skate-footer-actions">
          <button
            type="button"
            className="skate-immersive-toggle"
            disabled={!ready || !physicsReady}
            onClick={toggleImmersive}
          >
            <Maximize size={15} aria-hidden="true" />
            {t.immersive}
          </button>
          {mode === "play" && (
            <button
              type="button"
              className="skate-help-toggle"
              aria-label={t.help}
              aria-expanded={helpOpen}
              aria-controls={helpOpen ? "skate-help" : undefined}
              onClick={() => showHelp(!helpOpen)}
            >
              <CircleHelp size={19} />
            </button>
          )}
          <button
            type="button"
            className="skate-sound-button"
            title={sound ? t.mute : t.sound}
            aria-label={sound ? t.mute : t.sound}
            aria-pressed={sound}
            onClick={() => {
              setSound((value) => !value);
              engine.current?.setSound(!sound);
              canvas.current?.focus({ preventScroll: true });
            }}
          >
            {sound ? <Volume2 size={22} /> : <VolumeX size={22} />}
          </button>
        </div>
      </footer>
    </div>
  );
}
