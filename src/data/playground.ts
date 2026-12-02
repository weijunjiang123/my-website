import type { Locale } from './translations';

export const experiments = ['particles', 'pixels', 'beats', 'skate'] as const;
export type Experiment = typeof experiments[number];
export const playPath = (lang: Locale, experiment?: Experiment) => `${lang === 'zh' ? '/zh' : ''}/play/${experiment ? `${experiment}/` : ''}`;

export const playgroundCopy = {
  zh: {
    title: '游乐场', home: '返回主页', back: '所有实验', enter: '进入实验', language: 'EN',
    lead: '留点时间，', accent: '玩点没用的。',
    intro: '一些出于好奇做的小实验。没有任务，没有 KPI，点开就能玩。',
    footer: 'BUILT FOR THE JOY OF IT.', next: '接下来玩',
    particles: { title: '粒子引力场', description: '把光点聚成星云，再亲手把它打散。', hint: '移动鼠标或拖动手指，牵引你的星云。按住时，粒子会向外散开。' },
    pixels: { title: '像素画板', description: '画一个小小的自己，带走一张 PNG。', hint: '从一个小幽灵开始，或者清空画板，画点自己的东西。' },
    beats: { title: '口袋鼓机', description: '给今天写一段 16 拍的背景音乐。', hint: '点亮方格，按下播放。四种鼓声，十六种可能的落点。' },
    skate: { title: '我的滑板场', description: '搭一座自己的板场，翻板、磨杆，随便滑。', hint: '摆好道具，开始滑。没有分数，也不用赶时间。' },
  },
  en: {
    title: 'Playground', home: 'Back home', back: 'All experiments', enter: 'Open experiment', language: '中文',
    lead: 'A little time.', accent: 'A little less serious.',
    intro: 'Small experiments, made out of curiosity. No tasks, no KPIs. Just open something and play.',
    footer: 'BUILT FOR THE JOY OF IT.', next: 'Play next',
    particles: { title: 'Particle field', description: 'Gather a little galaxy. Then pull it apart.', hint: 'Move your mouse or drag a finger to guide the galaxy. Hold down to scatter the particles.' },
    pixels: { title: 'Pixel studio', description: 'Draw a tiny version of yourself. Keep the PNG.', hint: 'Start with a little ghost, or clear the canvas and make something of your own.' },
    beats: { title: 'Pocket beats', description: 'Give today a sixteen-step soundtrack.', hint: 'Light up a few steps and press play. Four drum sounds, sixteen places to land.' },
    skate: { title: 'Your little skatepark', description: 'Build your own spot. Flip, grind, and cruise.', hint: 'Place a few props, then go skate. No scores. No rush.' },
  },
} as const;
