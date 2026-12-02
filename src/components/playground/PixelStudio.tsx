import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import "./PixelStudio.css";

const SIZE = 16;
const COLORS = [
  "#5b5ce2",
  "#b6a4f0",
  "#f4ee79",
  "#f3aa8c",
  "#a6c9b5",
  "#91b9e8",
  "#121316",
  "#f7f7f5",
];
const NAMES = {
  zh: ["靛紫", "薰衣草", "柠檬黄", "蜜桃", "薄荷", "天空蓝", "墨黑", "纸白"],
  en: ["Indigo", "Lavender", "Lemon", "Peach", "Mint", "Sky", "Ink", "Paper"],
};
type Locale = "en" | "zh";
type Point = { x: number; y: number };
function samplePixels(): string[] {
  const pixels = Array<string>(SIZE * SIZE).fill("");
  const shape = new Set<number>();
  for (let y = 2; y <= 12; y++) {
    const min = y === 2 ? 6 : y === 3 ? 4 : y >= 11 ? 2 : 3;
    for (let x = min; x < SIZE - min; x++) shape.add(y * SIZE + x);
  }
  for (const x of [3, 4, 7, 8, 11, 12]) shape.add(13 * SIZE + x);
  for (const index of shape)
    pixels[index] = [-1, 1, -SIZE, SIZE].some(
      (offset) => !shape.has(index + offset),
    )
      ? COLORS[0]
      : COLORS[1];
  for (const y of [6, 7])
    for (const x of [6, 9]) pixels[y * SIZE + x] = COLORS[2];
  return pixels;
}
function lineBetween(from: Point, to: Point): number[] {
  const distance = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
  return Array.from({ length: distance + 1 }, (_, step) => {
    const ratio = distance ? step / distance : 0;
    return (
      Math.round(from.y + (to.y - from.y) * ratio) * SIZE +
      Math.round(from.x + (to.x - from.x) * ratio)
    );
  });
}
export default function PixelStudio({ lang }: { lang: Locale }) {
  const zh = lang === "zh";
  const [pixels, setPixels] = useState(samplePixels);
  const [color, setColor] = useState(COLORS[0]);
  const [history, setHistory] = useState<string[][]>([]);
  const [cursor, setCursor] = useState(0);
  const [exportResult, setExportResult] = useState<{
    pixels: string[];
    url: string;
  } | null>(null);
  const [exportError, setExportError] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const download = useRef<HTMLAnchorElement>(null);
  const pixelsRef = useRef(pixels);
  const stroke = useRef<{
    pointerId: number;
    last: Point;
    before: string[];
    changed: boolean;
    color: string;
  } | null>(null);
  useEffect(() => {
    const reset = () => {
      const next = samplePixels();
      pixelsRef.current = next;
      setPixels(next);
      setHistory([]);
      setExportResult(null);
      stroke.current = null;
      download.current?.removeAttribute("href");
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) reset();
    };
    window.addEventListener("pagehide", reset);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pagehide", reset);
      window.removeEventListener("pageshow", restore);
    };
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 512;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable");
        pixels.forEach((pixel, index) => {
          if (!COLORS.includes(pixel)) return;
          ctx.fillStyle = pixel;
          ctx.fillRect(
            (index % SIZE) * 32,
            Math.floor(index / SIZE) * 32,
            32,
            32,
          );
        });
        setExportResult({ pixels, url: canvas.toDataURL("image/png") });
        setExportError(false);
      } catch {
        setExportResult(null);
        setExportError(true);
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [pixels]);
  function remember(before: string[]) {
    setHistory((previous) => [...previous.slice(-49), before]);
  }
  function commit(next: string[]) {
    pixelsRef.current = next;
    setPixels(next);
  }
  function replace(next: string[]) {
    if (pixelsRef.current.every((pixel, index) => pixel === next[index]))
      return;
    remember(pixelsRef.current);
    commit(next);
  }
  function undo() {
    if (stroke.current || !history.length) return;
    commit(history[history.length - 1]);
    setHistory(history.slice(0, -1));
  }
  function pointAt(event: PointerEvent<HTMLDivElement>): Point | null {
    if (!grid.current) return null;
    const bounds = grid.current.getBoundingClientRect();
    const x = Math.floor(((event.clientX - bounds.left) / bounds.width) * SIZE);
    const y = Math.floor(((event.clientY - bounds.top) / bounds.height) * SIZE);
    return x >= 0 && x < SIZE && y >= 0 && y < SIZE ? { x, y } : null;
  }
  function paint(point: Point) {
    const current = stroke.current;
    if (!current) return;
    const next = pixelsRef.current.slice();
    let changed = false;
    for (const index of lineBetween(current.last, point)) {
      if (next[index] !== current.color) {
        next[index] = current.color;
        changed = true;
      }
    }
    current.last = point;
    if (!changed) return;
    if (!current.changed) {
      remember(current.before);
      current.changed = true;
    }
    commit(next);
  }
  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || stroke.current) return;
    const point = pointAt(event);
    if (!point) return;
    event.preventDefault();
    grid.current?.setPointerCapture(event.pointerId);
    stroke.current = {
      pointerId: event.pointerId,
      last: point,
      before: pixelsRef.current,
      changed: false,
      color,
    };
    const index = point.y * SIZE + point.x;
    setCursor(index);
    grid.current
      ?.querySelector<HTMLButtonElement>(`[data-pixel="${index}"]`)
      ?.focus({ preventScroll: true });
    paint(point);
  }
  function end(event: PointerEvent<HTMLDivElement>) {
    if (stroke.current?.pointerId !== event.pointerId) return;
    stroke.current = null;
    if (grid.current?.hasPointerCapture(event.pointerId))
      grid.current.releasePointerCapture(event.pointerId);
  }
  function paintCell(index: number) {
    const next = pixelsRef.current.slice();
    next[index] = color;
    replace(next);
  }
  function key(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const x = index % SIZE,
      y = Math.floor(index / SIZE);
    let next = index;
    if (event.key === "ArrowRight") next = y * SIZE + Math.min(SIZE - 1, x + 1);
    else if (event.key === "ArrowLeft") next = y * SIZE + Math.max(0, x - 1);
    else if (event.key === "ArrowDown")
      next = Math.min(SIZE - 1, y + 1) * SIZE + x;
    else if (event.key === "ArrowUp") next = Math.max(0, y - 1) * SIZE + x;
    else if (event.key === "Home") next = y * SIZE;
    else if (event.key === "End") next = y * SIZE + SIZE - 1;
    else if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      paintCell(index);
      return;
    } else return;
    event.preventDefault();
    setCursor(next);
    grid.current
      ?.querySelector<HTMLButtonElement>(`[data-pixel="${next}"]`)
      ?.focus();
  }
  const names = NAMES[lang];
  const href = exportResult?.pixels === pixels ? exportResult.url : undefined;
  return (
    <div className="pixel-studio">
      <div className="pixel-workspace">
        <div className="pixel-grid-meta">
          <span>16 × 16</span>
          <span>
            {zh ? "一格一格，慢慢来。" : "One tiny square at a time."}
          </span>
        </div>
        <div
          className="pixel-grid"
          ref={grid}
          role="grid"
          aria-label={
            zh ? "16 行 16 列像素画板" : "16 by 16 pixel drawing grid"
          }
          aria-describedby="pixel-grid-help"
          onPointerDown={start}
          onPointerMove={(event) => {
            if (stroke.current?.pointerId === event.pointerId) {
              const point = pointAt(event);
              if (point) paint(point);
            }
          }}
          onPointerUp={end}
          onPointerCancel={end}
          onLostPointerCapture={() => {
            stroke.current = null;
          }}
        >
          {Array.from({ length: SIZE }, (_, row) => (
            <div className="pixel-grid-row" role="row" key={row}>
              {pixels
                .slice(row * SIZE, (row + 1) * SIZE)
                .map((pixel, column) => {
                  const index = row * SIZE + column;
                  const name = pixel
                    ? names[COLORS.indexOf(pixel)]
                    : zh
                      ? "透明"
                      : "Transparent";
                  return (
                    <button
                      key={index}
                      type="button"
                      role="gridcell"
                      data-pixel={index}
                      tabIndex={cursor === index ? 0 : -1}
                      aria-label={
                        zh
                          ? `第 ${row + 1} 行，第 ${column + 1} 列，${name}`
                          : `Row ${row + 1}, column ${column + 1}, ${name}`
                      }
                      style={{ backgroundColor: pixel || "transparent" }}
                      onFocus={() => setCursor(index)}
                      onKeyDown={(event) => key(event, index)}
                      onClick={(event) => {
                        if (event.detail === 0) paintCell(index);
                      }}
                    />
                  );
                })}
            </div>
          ))}
        </div>
        <p className="play-hint pixel-grid-help" id="pixel-grid-help">
          {zh
            ? "按住拖动画画 · 方向键移动 · 空格填色"
            : "Drag to draw · Arrow keys to move · Space to paint"}
        </p>
      </div>
      <aside
        className="pixel-tools"
        aria-label={zh ? "画板工具" : "Drawing tools"}
      >
        <div className="pixel-tool-section">
          <div className="pixel-tool-heading">
            <h2>{zh ? "选个颜色" : "Pick a color"}</h2>
            <span>
              {color ? names[COLORS.indexOf(color)] : zh ? "橡皮擦" : "Eraser"}
            </span>
          </div>
          <div
            className="pixel-palette"
            role="group"
            aria-label={zh ? "调色盘" : "Color palette"}
          >
            {COLORS.map((value, index) => (
              <button
                key={value}
                type="button"
                className={`pixel-swatch${color === value ? " is-selected" : ""}`}
                style={{ backgroundColor: value }}
                aria-label={names[index]}
                aria-pressed={color === value}
                onClick={() => setColor(value)}
              >
                <span aria-hidden="true">{color === value ? "✓" : ""}</span>
              </button>
            ))}
          </div>
          <button
            className={`play-button pixel-eraser${color === "" ? " is-selected" : ""}`}
            type="button"
            aria-pressed={color === ""}
            onClick={() => setColor("")}
          >
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path d="m3 14 9-10a2 2 0 0 1 3 0l6 6a2 2 0 0 1 0 3l-7 8H9l-6-5a2 2 0 0 1 0-2Z" />
              <path d="m8 9 10 10M14 21h8" />
            </svg>
            {zh ? "橡皮擦" : "Eraser"}
          </button>
        </div>
        <div className="pixel-tool-section">
          <h2>{zh ? "改改也没关系" : "Room to change your mind"}</h2>
          <div className="pixel-actions">
            <button
              type="button"
              className="play-button"
              disabled={!history.length}
              onClick={undo}
            >
              {zh ? "撤销" : "Undo"} <span aria-hidden="true">↶</span>
            </button>
            <button
              type="button"
              className="play-button"
              onClick={() => replace(Array<string>(SIZE * SIZE).fill(""))}
            >
              {zh ? "清空画板" : "Clear"}
            </button>
            <button
              type="button"
              className="play-button"
              onClick={() => replace(samplePixels())}
            >
              {zh ? "召回小幽灵" : "Bring back the ghost"}
            </button>
          </div>
        </div>
        <div className="pixel-tool-section pixel-export">
          <a
            ref={download}
            className="play-button play-button-primary pixel-download"
            href={href}
            download="weijun-pixel-art.png"
            aria-disabled={!href}
            tabIndex={href ? 0 : -1}
            onClick={(event) => {
              if (!href) event.preventDefault();
            }}
          >
            {zh ? "带走这张画" : "Take your drawing"}
            <svg
              aria-hidden="true"
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5" />
            </svg>
          </a>
          <p className="play-hint">
            512 × 512 PNG · {zh ? "透明背景" : "Transparent background"}
          </p>
          <p className="pixel-save-status" role="status">
            {exportError
              ? zh
                ? "暂时无法导出，请换个浏览器重试。"
                : "Export unavailable. Try another browser."
              : zh
                ? "仅在当前页面绘画，不自动保存。"
                : "Draw on this page. No automatic saving."}
          </p>
        </div>
      </aside>
    </div>
  );
}
