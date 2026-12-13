export class SkateAudio {
  private context: AudioContext | null = null;
  private output: GainNode | null = null;
  private roll: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private noise: AudioBufferSourceNode | null = null;
  enabled = true;

  async unlock() {
    if (!this.enabled) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.output = this.context.createGain();
        this.output.gain.value = 0.22;
        this.output.connect(this.context.destination);
        const buffer = this.context.createBuffer(
          1,
          this.context.sampleRate,
          this.context.sampleRate,
        );
        const data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        this.noise = this.context.createBufferSource();
        this.noise.buffer = buffer;
        this.noise.loop = true;
        const filter = this.context.createBiquadFilter();
        this.filter = filter;
        filter.type = "lowpass";
        filter.frequency.value = 480;
        this.roll = this.context.createGain();
        this.roll.gain.value = 0;
        this.noise.connect(filter);
        filter.connect(this.roll);
        this.roll.connect(this.output);
        this.noise.start();
      }
      if (this.context.state === "suspended") await this.context.resume();
    } catch {
      /* Sound is optional; browser audio restrictions do not block the park. */
    }
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (this.output && this.context)
      this.output.gain.setTargetAtTime(
        enabled ? 0.22 : 0,
        this.context.currentTime,
        0.03,
      );
    if (enabled) void this.unlock();
  }

  rolling(speed: number, grounded: boolean, grind: boolean) {
    if (!this.context || !this.roll) return;
    const pace = Math.min(1, Math.abs(speed) / 6.6);
    this.filter?.frequency.setTargetAtTime(
      grind ? 1800 + 1700 * pace : 260 + 620 * pace,
      this.context.currentTime, 0.045,
    );
    this.roll.gain.setTargetAtTime(
      grounded || grind
        ? Math.min(0.07, Math.abs(speed) * 0.008) * (grind ? 1.4 : 1)
        : 0,
      this.context.currentTime,
      0.06,
    );
  }

  pop(landing = false, strength = 1) {
    const ctx = this.context;
    if (!ctx || !this.output || !this.enabled || ctx.state !== "running")
      return;
    const oscillator = ctx.createOscillator(),
      gain = ctx.createGain();
    const time = ctx.currentTime;
    oscillator.type = "triangle";
    oscillator.frequency.setValueAtTime(landing ? 135 : 260, time);
    oscillator.frequency.exponentialRampToValueAtTime(
      landing ? 45 : 80,
      time + 0.06,
    );
    gain.gain.setValueAtTime(landing ? 0.45 * strength : 0.22, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.09);
    oscillator.connect(gain);
    gain.connect(this.output);
    oscillator.start(time);
    oscillator.stop(time + 0.1);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
  }

  suspend() {
    this.rolling(0, false, false);
    void this.context?.suspend().catch(() => {});
  }
  destroy() {
    try {
      this.noise?.stop();
    } catch {
      /* Already stopped. */
    }
    this.noise?.disconnect();
    void this.context?.close().catch(() => {});
    this.context = null;
    this.output = null;
    this.roll = null;
    this.filter = null;
    this.noise = null;
  }
}
