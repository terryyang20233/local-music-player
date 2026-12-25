import { biquadCoefficients, usesNativeBiquad, type EqFilter, type EqMix } from "./eq";

/** 参数变化的平滑时间常数（秒），避免拖动滑杆时出现咔哒声。 */
const SMOOTH = 0.015;
/** 换一整条滤波器链时，旧链淡出后过这么久再断开（毫秒）。 */
const DISPOSE_AFTER_MS = 300;

type Chain = { input: GainNode; nodes: AudioNode[]; keys: string[] };

/** 同样的 key 序列可以原地改参数；不同就得新建一条链。IIR 滤波器建好后不能改系数。 */
function nodeKey(f: EqFilter): string {
  return usesNativeBiquad(f) ? `b:${f.type}` : `i:${f.type}:${f.freq}:${f.gain}:${f.q}`;
}

function sameKeys(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((k, i) => k === b[i]);
}

/**
 * 播放用的音频图：
 *
 *   <audio> → 源 → ReplayGain ┬→ 均衡通路（前级 → 滤波器链）┬→ 频谱分析 → 输出
 *                             └→ 直通通路 ─────────────────┘
 *
 * 开关和"对比原声"只是调两条通路的音量，切换平滑，不重新接线。
 */
export class PlaybackGraph {
  readonly ctx: AudioContext;
  readonly analyser: AnalyserNode;
  private readonly replay: GainNode;
  private readonly dry: GainNode;
  private readonly out: GainNode;
  private chain: Chain | null = null;

  constructor(audio: HTMLAudioElement, Ctx: typeof AudioContext) {
    // 播放音乐不在乎几十毫秒的延迟，用大一些的缓冲换更少的爆音
    this.ctx = new Ctx({ latencyHint: "playback" });
    const source = this.ctx.createMediaElementSource(audio);
    this.replay = this.ctx.createGain();
    this.dry = this.ctx.createGain();
    this.out = this.ctx.createGain();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 64;
    this.analyser.smoothingTimeConstant = 0.78;
    source.connect(this.replay);
    this.replay.connect(this.dry);
    this.dry.connect(this.out);
    this.out.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);
  }

  get sampleRate(): number {
    return this.ctx.sampleRate;
  }

  private ramp(param: AudioParam, value: number) {
    param.setTargetAtTime(value, this.ctx.currentTime, SMOOTH);
  }

  setReplayGain(factor: number) {
    this.ramp(this.replay.gain, factor);
  }

  setEq({ filters, wet, dry }: EqMix) {
    this.ramp(this.dry.gain, dry);
    const keys = filters.map(nodeKey);
    if (this.chain && sameKeys(this.chain.keys, keys)) {
      filters.forEach((f, i) => {
        const node = this.chain!.nodes[i];
        if (node instanceof BiquadFilterNode) this.updateBiquad(node, f);
      });
      this.ramp(this.chain.input.gain, wet);
      return;
    }
    // 结构变了（导入 / 开关耳机校正）：新链淡入，旧链淡出后断开
    const old = this.chain;
    this.chain = this.buildChain(filters, keys);
    this.ramp(this.chain.input.gain, wet);
    if (old) {
      this.ramp(old.input.gain, 0);
      window.setTimeout(() => this.dispose(old), DISPOSE_AFTER_MS);
    }
  }

  private updateBiquad(node: BiquadFilterNode, f: EqFilter) {
    const nyquist = this.ctx.sampleRate / 2;
    this.ramp(node.frequency, Math.min(f.freq, nyquist * 0.998));
    this.ramp(node.gain, f.gain);
    this.ramp(node.Q, f.q);
  }

  private buildChain(filters: EqFilter[], keys: string[]): Chain {
    const input = this.ctx.createGain();
    input.gain.value = 0;
    const nodes: AudioNode[] = filters.map((f) => {
      if (usesNativeBiquad(f)) {
        const node = this.ctx.createBiquadFilter();
        node.type = f.type;
        node.frequency.value = Math.min(f.freq, (this.ctx.sampleRate / 2) * 0.998);
        node.gain.value = f.gain;
        node.Q.value = f.q;
        return node;
      }
      const { b, a } = biquadCoefficients(f, this.ctx.sampleRate);
      return this.ctx.createIIRFilter(b, a);
    });
    this.replay.connect(input);
    let prev: AudioNode = input;
    for (const node of nodes) {
      prev.connect(node);
      prev = node;
    }
    prev.connect(this.out);
    return { input, nodes, keys };
  }

  private dispose(chain: Chain) {
    try {
      this.replay.disconnect(chain.input);
    } catch {
      /* 已经断开 */
    }
    chain.input.disconnect();
    for (const node of chain.nodes) node.disconnect();
  }
}
