import { useCallback, useEffect, useRef, useState } from 'react';
import './BeatMachine.css';

type Props = { lang: 'en' | 'zh' };
type Pattern = boolean[][];
type Engine = {
  context: AudioContext;
  output: GainNode;
  noise: AudioBuffer;
  sources: Set<AudioScheduledSourceNode>;
};

const TRACKS = ['KICK', 'SNARE', 'HI-HAT', 'CLAP'];
const TRACKS_ZH = ['底鼓', '军鼓', '踩镲', '拍手'];
const PRESETS = [
  [[0, 4, 8, 12], [4, 12], [0, 2, 4, 6, 8, 10, 12, 14], [6, 14]],
  [[0, 3, 8, 10], [4, 12], [0, 2, 5, 6, 8, 10, 13, 14], [12, 15]],
  [[0, 6, 10], [4, 12], [0, 1, 3, 6, 8, 9, 11, 14], [7, 15]],
];

const makePattern = (preset: number): Pattern => PRESETS[preset].map((steps) =>
  Array.from({ length: 16 }, (_, step) => steps.includes(step)),
);

function makeEngine(): Engine {
  const context = new AudioContext();
  const output = context.createGain();
  output.gain.value = 0;
  output.connect(context.destination);
  const noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
  return { context, output, noise, sources: new Set() };
}

function sourceLifetime(engine: Engine, source: AudioScheduledSourceNode, end: number, cleanup: () => void) {
  engine.sources.add(source);
  source.onended = () => {
    engine.sources.delete(source);
    source.disconnect();
    cleanup();
  };
  source.stop(end);
}

function playVoice(engine: Engine, track: number, time: number) {
  const { context, output } = engine;
  const envelope = context.createGain();
  envelope.connect(output);

  if (track === 0) {
    const oscillator = context.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(150, time);
    oscillator.frequency.exponentialRampToValueAtTime(45, time + 0.14);
    envelope.gain.setValueAtTime(0.8, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + 0.28);
    oscillator.connect(envelope);
    oscillator.start(time);
    sourceLifetime(engine, oscillator, time + 0.3, () => envelope.disconnect());
    return;
  }

  const noise = context.createBufferSource();
  noise.buffer = engine.noise;
  const filter = context.createBiquadFilter();
  filter.type = track === 3 ? 'bandpass' : 'highpass';
  filter.frequency.value = track === 2 ? 7500 : track === 3 ? 1700 : 1400;
  filter.Q.value = track === 3 ? 0.7 : 0.5;
  noise.connect(filter);
  filter.connect(envelope);

  const duration = track === 2 ? 0.065 : track === 3 ? 0.19 : 0.15;
  const amplitude = track === 2 ? 0.3 : track === 3 ? 0.45 : 0.5;
  envelope.gain.setValueAtTime(amplitude, time);
  if (track === 3) {
    for (const offset of [0.012, 0.024]) {
      envelope.gain.exponentialRampToValueAtTime(0.03, time + offset - 0.003);
      envelope.gain.setValueAtTime(amplitude, time + offset);
    }
  }
  envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
  noise.start(time);
  sourceLifetime(engine, noise, time + duration + 0.02, () => {
    filter.disconnect();
    envelope.disconnect();
  });

  if (track === 1) {
    const body = context.createOscillator();
    const bodyGain = context.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(175, time);
    bodyGain.gain.setValueAtTime(0.35, time);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, time + 0.08);
    body.connect(bodyGain);
    bodyGain.connect(output);
    body.start(time);
    sourceLifetime(engine, body, time + 0.1, () => bodyGain.disconnect());
  }
}

export default function BeatMachine({ lang }: Props) {
  const zh = lang === 'zh';
  const [pattern, setPattern] = useState<Pattern>(() => makePattern(0));
  const [preset, setPreset] = useState<number | null>(0);
  const [bpm, setBpm] = useState(108);
  const [volume, setVolume] = useState(55);
  const [playing, setPlaying] = useState(false);
  const [starting, setStarting] = useState(false);
  const [activeStep, setActiveStep] = useState(-1);
  const [error, setError] = useState('');
  const engineRef = useRef<Engine | null>(null);
  const patternRef = useRef(pattern);
  const bpmRef = useRef(bpm);
  const volumeRef = useRef(volume);
  const runningRef = useRef(false);
  const sessionRef = useRef(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const visualTimers = useRef(new Set<ReturnType<typeof setTimeout>>());

  const stop = useCallback(() => {
    sessionRef.current += 1;
    runningRef.current = false;
    if (intervalRef.current !== null) clearInterval(intervalRef.current);
    intervalRef.current = null;
    visualTimers.current.forEach(clearTimeout);
    visualTimers.current.clear();
    const engine = engineRef.current;
    if (engine) {
      engine.output.gain.cancelScheduledValues(engine.context.currentTime);
      engine.output.gain.setValueAtTime(0, engine.context.currentTime);
      engine.sources.forEach((source) => {
        try { source.stop(); } catch { /* A naturally ended voice needs no cleanup. */ }
      });
      engine.sources.clear();
    }
    setPlaying(false);
    setStarting(false);
    setActiveStep(-1);
  }, []);

  useEffect(() => {
    const pauseWhenHidden = () => {
      if (!document.hidden) return;
      stop();
      void engineRef.current?.context.suspend().catch(() => {});
    };
    document.addEventListener('visibilitychange', pauseWhenHidden);
    return () => {
      document.removeEventListener('visibilitychange', pauseWhenHidden);
      stop();
      void engineRef.current?.context.close().catch(() => {});
      engineRef.current = null;
    };
  }, [stop]);

  async function togglePlayback() {
    if (runningRef.current || starting) { stop(); return; }
    const session = ++sessionRef.current;
    setStarting(true);
    setError('');
    try {
      const engine = engineRef.current ?? makeEngine();
      engineRef.current = engine;
      await engine.context.resume();
      if (session !== sessionRef.current) return;
      if (engine.context.state !== 'running') throw new Error('Audio is unavailable');
      engine.output.gain.setValueAtTime(volumeRef.current / 100 * 0.6, engine.context.currentTime);
      runningRef.current = true;
      setPlaying(true);
      setStarting(false);
      let step = 0;
      let nextTime = engine.context.currentTime + 0.035;

      const schedule = () => {
        if (!runningRef.current || session !== sessionRef.current) return;
        // Catch up after a long main-thread stall instead of scheduling a burst of old notes.
        if (nextTime < engine.context.currentTime) nextTime = engine.context.currentTime + 0.02;
        while (nextTime < engine.context.currentTime + 0.1) {
          for (let track = 0; track < 4; track += 1) {
            if (patternRef.current[track][step]) playVoice(engine, track, nextTime);
          }
          const shownStep = step;
          const timer = setTimeout(() => {
            visualTimers.current.delete(timer);
            if (runningRef.current && session === sessionRef.current) setActiveStep(shownStep);
          }, Math.max(0, (nextTime - engine.context.currentTime) * 1000));
          visualTimers.current.add(timer);
          nextTime += 60 / bpmRef.current / 4;
          step = (step + 1) % 16;
        }
      };
      schedule();
      intervalRef.current = setInterval(schedule, 25);
    } catch {
      if (session !== sessionRef.current) return;
      stop();
      setError(zh ? '浏览器暂时无法播放声音。请确认声音权限，或换一个支持 Web Audio 的浏览器。' : 'Audio could not start. Check browser sound permissions, or try a browser with Web Audio support.');
    }
  }

  function updatePattern(next: Pattern) {
    patternRef.current = next;
    setPattern(next);
  }

  function toggleStep(track: number, step: number) {
    const next = patternRef.current.map((row, index) => index === track
      ? row.map((on, column) => column === step ? !on : on) : row);
    updatePattern(next);
    setPreset(null);
  }

  const presetNames = zh ? ['四四拍', '慢慢摇', '碎拍游走'] : ['Four on the floor', 'Easy sway', 'Broken beat'];
  const trackNames = zh ? TRACKS_ZH : TRACKS;

  return (
    <div className="beat-machine">
      <div className="beat-controls">
        <button type="button" className="play-button play-button-primary beat-transport" onClick={togglePlayback} aria-pressed={playing}>
          <span aria-hidden="true">{playing || starting ? '■' : '▶'}</span>
          {starting ? (zh ? '取消' : 'Cancel') : playing ? (zh ? '停止' : 'Stop') : (zh ? '开始播放' : 'Play beat')}
        </button>
        <label className="beat-range">
          <span>{zh ? '速度' : 'Tempo'} <output>{bpm} <span className="beat-unit">BPM</span></output></span>
          <input type="range" min="70" max="160" value={bpm} onChange={(event) => {
            const next = Number(event.target.value);
            bpmRef.current = next;
            setBpm(next);
          }} />
        </label>
        <label className="beat-range beat-volume">
          <span>{zh ? '音量' : 'Volume'} <output>{volume}%</output></span>
          <input type="range" min="0" max="100" value={volume} onChange={(event) => {
            const next = Number(event.target.value);
            volumeRef.current = next;
            setVolume(next);
            const engine = engineRef.current;
            if (engine && runningRef.current) engine.output.gain.setTargetAtTime(next / 100 * 0.6, engine.context.currentTime, 0.015);
          }} />
        </label>
      </div>

      <div className="beat-scroll" role="region" tabIndex={0} aria-label={zh ? '16 拍节奏编辑器，可左右滚动' : '16-step beat editor, scroll horizontally'}>
        <div className="beat-grid">
          <div className="beat-grid-heading"><span className="beat-mono">{zh ? '音轨 / 拍点' : 'TRACK / STEP'}</span>
            {Array.from({ length: 16 }, (_, step) => <span key={step} className={`beat-step-number ${step === activeStep ? 'is-current' : ''}`}>{String(step + 1).padStart(2, '0')}</span>)}
          </div>
          {pattern.map((row, track) => <div key={TRACKS[track]} className={`beat-row beat-track-${track}`}>
            <div className="beat-track-label"><span>{trackNames[track]}</span><small>{TRACKS[track]}</small></div>
            {row.map((on, step) => <button key={step} type="button"
              className={`beat-step ${on ? 'is-on' : ''} ${activeStep === step ? 'is-current' : ''} ${step % 4 === 0 ? 'beat-bar-start' : ''}`}
              aria-label={zh ? `${trackNames[track]}，第 ${step + 1} 格` : `${trackNames[track]}, step ${step + 1}`}
              aria-pressed={on} onClick={() => toggleStep(track, step)}><span aria-hidden="true" /></button>)}
          </div>)}
        </div>
      </div>

      <div className="beat-bottom">
        <div className="beat-presets" role="group" aria-label={zh ? '节奏预设' : 'Beat presets'}>
          <span className="beat-preset-label">{zh ? '从这里开始' : 'A little inspiration'}</span>
          {presetNames.map((name, index) => <button type="button" key={name} aria-pressed={preset === index}
            className={`beat-preset ${preset === index ? 'is-selected' : ''}`}
            onClick={() => { updatePattern(makePattern(index)); setPreset(index); }}>{name}</button>)}
        </div>
        <button type="button" className="play-button beat-clear" onClick={() => {
          updatePattern(Array.from({ length: 4 }, () => Array<boolean>(16).fill(false)));
          setPreset(null);
        }}>{zh ? '清空节奏' : 'Clear pattern'}</button>
      </div>
      <p className="play-hint beat-description">{zh ? '点亮方块，编出你的循环。每 4 格是一拍，16 格刚好一小节。戴上耳机，慢慢调。' : 'Light up a few squares and make it loop. Four steps per beat, sixteen per bar. Headphones on, take your time.'}</p>
      {error ? <p className="beat-error" role="alert">{error}</p> : null}
    </div>
  );
}
