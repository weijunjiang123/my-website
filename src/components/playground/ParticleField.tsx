import { useEffect, useRef, useState } from 'react';
import type { Locale } from '../../data/translations';
import './ParticleField.css';

const palettes = [
  { name: { zh: '靛蓝', en: 'Indigo' }, colors: ['#5b5ce2', '#9290ee', '#3839b4'] },
  { name: { zh: '落日', en: 'Sunset' }, colors: ['#d86f50', '#f0ab63', '#aa536b'] },
  { name: { zh: '薄荷', en: 'Mint' }, colors: ['#268879', '#65b7a5', '#346a85'] },
];
type Particle = { x: number; y: number; vx: number; vy: number; radius: number; angle: number; arm: number; size: number };

export default function ParticleField({ lang }: { lang: Locale }) {
  const zh = lang === 'zh';
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pointer = useRef({ x: 0, y: 0, active: false, scatter: false });
  const settings = useRef({ paused: false, palette: 0 });
  const redraw = useRef<() => void>(() => {});
  const burst = useRef(false);
  const [count, setCount] = useState(900);
  const [palette, setPalette] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reset, setReset] = useState(0);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setPaused(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    settings.current = { paused, palette };
    redraw.current();
  }, [paused, palette]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) { setUnavailable(true); return; }
    let width = 1;
    let height = 1;
    let frame = 0;
    let lastTime = 0;
    let rotation = 0;
    let particles: Particle[] = [];
    const seed = () => {
      particles = Array.from({ length: count }, (_, i) => {
        const radius = Math.sqrt(Math.random()) * Math.min(width * .44, height * .65);
        const arm = i % 3;
        const angle = radius * .026 + arm * Math.PI * 2 / 3 + (Math.random() - .5) * .5;
        return { x: width / 2 + Math.cos(angle) * radius, y: height / 2 + Math.sin(angle) * radius * .62, vx: 0, vy: 0, radius, angle, arm, size: .65 + Math.random() * 1.2 };
      });
    };
    const render = (time: number) => {
      frame = 0;
      const moving = !settings.current.paused && !document.hidden;
      const dt = Math.min(Math.max((time - lastTime) / 16.67, .2), 2);
      lastTime = time;
      if (moving) rotation += .0018 * dt;
      ctx.clearRect(0, 0, width, height);
      const colors = palettes[settings.current.palette].colors;
      const scatterAll = burst.current && moving;
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (moving) {
          const angle = p.angle + rotation;
          const targetX = width / 2 + Math.cos(angle) * p.radius;
          const targetY = height / 2 + Math.sin(angle) * p.radius * .62;
          p.vx += (targetX - p.x) * .0035 * dt;
          p.vy += (targetY - p.y) * .0035 * dt;
          const source = pointer.current;
          if (source.active || scatterAll) {
            const dx = p.x - (scatterAll ? width / 2 : source.x);
            const dy = p.y - (scatterAll ? height / 2 : source.y);
            const distance = Math.max(Math.hypot(dx, dy), 12);
            const reach = scatterAll ? 900 : 190;
            if (distance < reach) {
              const force = scatterAll ? 12 : (1 - distance / reach) * (source.scatter ? 2.5 : -.7);
              p.vx += dx / distance * force * dt;
              p.vy += dy / distance * force * dt;
            }
          }
          p.vx *= Math.pow(.94, dt);
          p.vy *= Math.pow(.94, dt);
          p.x += p.vx * dt;
          p.y += p.vy * dt;
        }
        ctx.fillStyle = colors[i % colors.length];
        ctx.globalAlpha = .45 + (i % 6) * .1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      burst.current = false;
      ctx.globalAlpha = 1;
      if (moving) frame = requestAnimationFrame(render);
    };
    const schedule = () => {
      if (frame) cancelAnimationFrame(frame);
      lastTime = performance.now();
      frame = requestAnimationFrame(render);
    };
    const resize = () => {
      const bounds = canvas.getBoundingClientRect();
      width = bounds.width;
      height = bounds.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
      schedule();
    };
    const onVisibility = () => {
      if (document.hidden) { cancelAnimationFrame(frame); frame = 0; }
      else schedule();
    };
    redraw.current = schedule;
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    document.addEventListener('visibilitychange', onVisibility);
    resize();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      redraw.current = () => {};
    };
  }, [count, reset]);

  return <div className="particle-project">
    <div className="particle-stage">
      <canvas ref={canvasRef} tabIndex={0} role="img"
        aria-label={zh ? '可交互星云。方向键移动引力中心，空格打散。' : 'Interactive galaxy. Arrow keys move gravity; Space scatters it.'}
        onPointerMove={event => {
          const rect = event.currentTarget.getBoundingClientRect();
          pointer.current = { x: event.clientX - rect.left, y: event.clientY - rect.top, active: true, scatter: Boolean(event.buttons) };
        }}
        onPointerDown={event => {
          event.currentTarget.setPointerCapture(event.pointerId);
          const rect = event.currentTarget.getBoundingClientRect();
          pointer.current = { x: event.clientX - rect.left, y: event.clientY - rect.top, active: true, scatter: true };
        }}
        onPointerUp={event => {
          pointer.current.scatter = false;
          if (event.pointerType !== 'mouse') pointer.current.active = false;
        }}
        onPointerCancel={() => { pointer.current.active = false; pointer.current.scatter = false; }}
        onPointerLeave={() => { pointer.current.active = false; pointer.current.scatter = false; }}
        onBlur={() => { pointer.current.active = false; }}
        onKeyDown={event => {
          if (event.key === ' ') { event.preventDefault(); burst.current = true; return; }
          if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          const p = pointer.current;
          if (!p.active) { p.x = rect.width / 2; p.y = rect.height / 2; }
          p.active = true; p.scatter = false;
          p.x = Math.max(0, Math.min(rect.width, p.x + (event.key === 'ArrowLeft' ? -25 : event.key === 'ArrowRight' ? 25 : 0)));
          p.y = Math.max(0, Math.min(rect.height, p.y + (event.key === 'ArrowUp' ? -25 : event.key === 'ArrowDown' ? 25 : 0)));
        }}>
        {zh ? '你的浏览器不支持 Canvas。' : 'Your browser does not support Canvas.'}
      </canvas>
      <div className="particle-caption" aria-hidden="true"><span>GRAVITY, AT PLAY.</span><span>{String(count).padStart(4, '0')} PARTICLES</span></div>
      {unavailable && <p role="status" className="particle-unavailable">{zh ? '无法创建画布，请试试其他浏览器。' : 'Canvas is unavailable. Try another browser.'}</p>}
    </div>
    <div className="particle-controls">
      <div className="play-toolbar">
        <button type="button" className="play-button play-button-primary" aria-pressed={!paused} onClick={() => setPaused(value => !value)}>{paused ? (zh ? '继续运动' : 'Resume') : (zh ? '暂停运动' : 'Pause')}</button>
        <button type="button" className="play-button" disabled={paused} onClick={() => { burst.current = true; }}>{zh ? '打散星云' : 'Scatter'}</button>
        <button type="button" className="play-button" onClick={() => { pointer.current.active = false; setReset(value => value + 1); }}>{zh ? '重新聚合' : 'Regroup'}</button>
      </div>
      <div className="particle-settings">
        <fieldset className="particle-colors"><legend>{zh ? '色彩' : 'Color'}</legend>{palettes.map((item, index) => <button type="button" key={index} aria-label={item.name[lang]} aria-pressed={palette === index} style={{ background: item.colors[0] }} onClick={() => setPalette(index)} />)}</fieldset>
        <label className="particle-density">{zh ? '粒子数量' : 'Particles'} <output>{count}</output><input aria-label={zh ? '粒子数量' : 'Particle count'} type="range" min="300" max="1500" step="300" value={count} onChange={event => setCount(Number(event.target.value))} /></label>
      </div>
    </div>
    <p className="play-hint">{paused ? (zh ? '运动已暂停。点击「继续运动」开始；减少动态效果偏好也会默认暂停。' : 'Motion is paused. Press Resume to play. Reduced motion preferences pause it by default.') : (zh ? '试试按住画布，或者把星云整个打散。键盘也能玩：方向键牵引，空格打散。' : 'Try holding the canvas, or scatter the whole galaxy. Keyboard: arrow keys to guide, Space to scatter.')}</p>
  </div>;
}
