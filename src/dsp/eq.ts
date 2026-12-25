/**
 * 均衡器的计算部分：滤波器系数、频响、前级衰减、响度对齐、预设和 AutoEq 导入。
 * 全是纯函数，不依赖 AudioContext，频响曲线和测试都用这里算出的结果。
 * 系数按 RBJ Audio EQ Cookbook，和 Web Audio 的 BiquadFilterNode 一致。
 */

export type EqFilterType = "peaking" | "lowshelf" | "highshelf" | "lowpass" | "highpass";

/** freq 单位 Hz，gain 单位 dB（低通 / 高通忽略），q 为线性 Q 值。 */
export type EqFilter = { type: EqFilterType; freq: number; gain: number; q: number };

export type HeadphoneProfile = { name: string; filters: EqFilter[] };

export type EqSettings = {
  /** 总开关。关闭时信号完全不经过均衡器。 */
  enabled: boolean;
  /** 图示均衡器各频段的增益（dB），和 GRAPHIC_FREQS 一一对应。 */
  bands: number[];
  /** 当前预设的 id；手动拖动后变成 "custom"。 */
  preset: string;
  /** 导入的耳机校正（AutoEq 等参量均衡配置）。 */
  headphone: HeadphoneProfile | null;
  headphoneOn: boolean;
};

/** 交给音频图的结果：滤波器链，以及均衡通路（wet）和直通通路（dry）的音量倍数。 */
export type EqMix = { filters: EqFilter[]; wet: number; dry: number };

export type EqOutput = EqMix & {
  /** 自动前级衰减（dB，≤ 0），保证均衡后任何频率都不超过原电平。 */
  preampDb: number;
  /** 对比原声时直通通路的音量（dB，≤ 0），让两边听起来一样响。 */
  matchDb: number;
  /** 均衡器实际上什么都不改（全部 0 dB），此时直接走直通。 */
  identity: boolean;
};

export const GRAPHIC_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const GRAPHIC_LABELS = ["31", "62", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"];
/** 一个倍频程带宽的 Q 值。 */
export const GRAPHIC_Q = 1.41;
export const BAND_LIMIT = 12;
export const MAX_FILTERS = 32;
/** AudioContext 建好之前用来画曲线的采样率。 */
export const DEFAULT_SAMPLE_RATE = 48000;

export type EqPreset = { id: string; label: string; bands: number[] };

export const PRESETS: EqPreset[] = [
  { id: "flat", label: "平直", bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: "bass", label: "低音", bands: [5, 4.5, 3, 1, 0, 0, 0, 0, 0, 0] },
  { id: "vocal", label: "人声", bands: [-2, -1.5, -1, 0.5, 2, 3, 2.5, 1, 0, -1] },
  { id: "bright", label: "明亮", bands: [0, 0, 0, 0, 0, 0.5, 1.5, 2.5, 3.5, 4] },
  { id: "warm", label: "温暖", bands: [2, 2, 1.5, 1, 0, 0, -0.5, -1.5, -2.5, -3] },
  { id: "vshape", label: "V 形", bands: [4, 3.5, 2, 0, -1, -1.5, 0, 1.5, 3, 3.5] },
];

export const DEFAULT_EQ: EqSettings = {
  enabled: false,
  bands: PRESETS[0].bands.slice(),
  preset: "flat",
  headphone: null,
  headphoneOn: true,
};

// ---- 滤波器系数与频响 ----

export type Coefficients = { b: [number, number, number]; a: [number, number, number] };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** RBJ 双二阶滤波器系数，已按 a0 归一化。 */
export function biquadCoefficients(f: EqFilter, sampleRate: number): Coefficients {
  const freq = clamp(f.freq, 1, sampleRate * 0.499);
  const w0 = (2 * Math.PI * freq) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * Math.max(f.q, 1e-3));
  const A = 10 ** (f.gain / 40);
  const sqA2a = 2 * Math.sqrt(A) * alpha;
  let b: [number, number, number];
  let a: [number, number, number];
  switch (f.type) {
    case "peaking":
      b = [1 + alpha * A, -2 * cos, 1 - alpha * A];
      a = [1 + alpha / A, -2 * cos, 1 - alpha / A];
      break;
    case "lowshelf":
      b = [A * (A + 1 - (A - 1) * cos + sqA2a), 2 * A * (A - 1 - (A + 1) * cos), A * (A + 1 - (A - 1) * cos - sqA2a)];
      a = [A + 1 + (A - 1) * cos + sqA2a, -2 * (A - 1 + (A + 1) * cos), A + 1 + (A - 1) * cos - sqA2a];
      break;
    case "highshelf":
      b = [A * (A + 1 + (A - 1) * cos + sqA2a), -2 * A * (A - 1 + (A + 1) * cos), A * (A + 1 + (A - 1) * cos - sqA2a)];
      a = [A + 1 - (A - 1) * cos + sqA2a, 2 * (A - 1 - (A + 1) * cos), A + 1 - (A - 1) * cos - sqA2a];
      break;
    case "lowpass":
      b = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2];
      a = [1 + alpha, -2 * cos, 1 - alpha];
      break;
    case "highpass":
      b = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
      a = [1 + alpha, -2 * cos, 1 - alpha];
      break;
  }
  const a0 = a[0];
  return { b: [b[0] / a0, b[1] / a0, b[2] / a0], a: [1, a[1] / a0, a[2] / a0] };
}

/** 系数在某个频率上的增益（dB）。 */
function coefficientsGainDb({ b, a }: Coefficients, freq: number, sampleRate: number): number {
  const w = (2 * Math.PI * freq) / sampleRate;
  const c1 = Math.cos(w);
  const s1 = Math.sin(w);
  const c2 = Math.cos(2 * w);
  const s2 = Math.sin(2 * w);
  const nr = b[0] + b[1] * c1 + b[2] * c2;
  const ni = b[1] * s1 + b[2] * s2;
  const dr = a[0] + a[1] * c1 + a[2] * c2;
  const di = a[1] * s1 + a[2] * s2;
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}

export function filterGainDb(f: EqFilter, freq: number, sampleRate: number): number {
  return coefficientsGainDb(biquadCoefficients(f, sampleRate), freq, sampleRate);
}

/** lo 到 hi 之间按对数均匀分布的 n 个频率。 */
export function logFrequencies(n: number, lo = 20, hi = 20000): number[] {
  const ratio = Math.log(hi / lo);
  return Array.from({ length: n }, (_, i) => lo * Math.exp((ratio * i) / Math.max(1, n - 1)));
}

/** 整条滤波器链在各频率上的总增益（dB）。 */
export function responseDb(filters: EqFilter[], freqs: number[], sampleRate: number): number[] {
  const out = new Array<number>(freqs.length).fill(0);
  for (const f of filters) {
    const coeffs = biquadCoefficients(f, sampleRate);
    for (let i = 0; i < freqs.length; i += 1) out[i] += coefficientsGainDb(coeffs, freqs[i], sampleRate);
  }
  return out;
}

/** 20 Hz–20 kHz，每个倍频程约 48 个点，足够找出峰值。 */
const ANALYSIS_FREQS = logFrequencies(481);
/** 估算响度用的频段：音乐能量大致按倍频程均匀分布（粉红噪声），两端听感贡献很小，不算在内。 */
const LOUDNESS_FREQS = logFrequencies(241, 40, 16000);

/** 自动前级衰减：均衡后最高的提升量取负，没有提升时为 0。 */
export function preampDb(filters: EqFilter[], sampleRate: number): number {
  const freqs = ANALYSIS_FREQS.filter((f) => f < sampleRate / 2);
  const max = Math.max(0, ...responseDb(filters, freqs, sampleRate));
  return max > 0 ? -max : 0;
}

/**
 * 均衡（含前级衰减）对整体响度的影响（dB）：按粉红噪声在 40 Hz–16 kHz 的平均功率增益估算。
 * 对比原声时把直通通路调到这个音量，避免"哪边更响就觉得哪边更好"。
 */
export function loudnessOffsetDb(filters: EqFilter[], preamp: number, sampleRate: number): number {
  const freqs = LOUDNESS_FREQS.filter((f) => f < sampleRate / 2);
  const gains = responseDb(filters, freqs, sampleRate);
  const meanPower = gains.reduce((sum, g) => sum + 10 ** ((g + preamp) / 10), 0) / gains.length;
  return Math.min(0, 10 * Math.log10(meanPower));
}

/**
 * Web Audio 的架式滤波器固定斜率 S = 1，相当于 Q = 1/√2；Q 是别的值，或是低通 / 高通
 * （BiquadFilterNode 的 Q 以 dB 计，换算麻烦），就改用 IIRFilterNode 按这里的系数实现。
 */
export function usesNativeBiquad(f: EqFilter): boolean {
  if (f.type === "peaking") return true;
  if (f.type === "lowshelf" || f.type === "highshelf") return Math.abs(f.q - Math.SQRT1_2) < 0.01;
  return false;
}

function isIdentityFilter(f: EqFilter): boolean {
  return f.type !== "lowpass" && f.type !== "highpass" && Math.abs(f.gain) < 0.01;
}

export function graphicFilters(bands: number[]): EqFilter[] {
  return GRAPHIC_FREQS.map((freq, i) => ({ type: "peaking", freq, gain: bands[i] ?? 0, q: GRAPHIC_Q }));
}

/** 实际生效的滤波器：先耳机校正，再图示均衡。 */
export function activeFilters(settings: EqSettings): EqFilter[] {
  const headphone = settings.headphoneOn && settings.headphone ? settings.headphone.filters : [];
  return [...headphone, ...graphicFilters(settings.bands)];
}

/**
 * 根据设置算出音频图该怎么接：
 * - 关闭：只走直通，音量不变
 * - 开启：只走均衡通路，前面先衰减 preampDb 防止削波
 * - 对比原声：只走直通，音量降到和均衡后一样响
 */
export function eqOutput(settings: EqSettings, sampleRate: number, comparing: boolean): EqOutput {
  const filters = activeFilters(settings);
  const identity = filters.every(isIdentityFilter);
  const preamp = identity ? 0 : preampDb(filters, sampleRate);
  const matchDb = identity ? 0 : loudnessOffsetDb(filters, preamp, sampleRate);
  const base = { filters, preampDb: preamp, matchDb, identity };
  if (!settings.enabled || identity) return { ...base, wet: 0, dry: 1 };
  if (comparing) return { ...base, wet: 0, dry: 10 ** (matchDb / 20) };
  return { ...base, wet: 10 ** (preamp / 20), dry: 0 };
}

// ---- 导入 AutoEq / Equalizer APO 的参量均衡配置 ----

const TYPE_MAP: Record<string, EqFilterType> = {
  PK: "peaking",
  PEQ: "peaking",
  LS: "lowshelf",
  LSC: "lowshelf",
  HS: "highshelf",
  HSC: "highshelf",
  LP: "lowpass",
  LPQ: "lowpass",
  HP: "highpass",
  HPQ: "highpass",
};

export type ParsedProfile = { filters: EqFilter[]; preamp: number | null; skipped: number };

const NUM = "([-+]?\\d+(?:\\.\\d+)?)";
const FILTER_RE = new RegExp(
  `^Filter\\s*\\d*\\s*:\\s*(ON|OFF)\\s+([A-Z]+)\\s+Fc\\s+${NUM}\\s*Hz` +
    `(?:\\s+Gain\\s+${NUM}\\s*dB)?(?:\\s+(?:Q\\s+${NUM}|BW\\s+Oct\\s+${NUM}))?`,
  "i",
);
const PREAMP_RE = new RegExp(`^Preamp\\s*:\\s*${NUM}\\s*dB`, "i");

/** 以倍频程表示的带宽换算成 Q。 */
export function bandwidthToQ(octaves: number): number {
  const p = 2 ** octaves;
  return Math.sqrt(p) / (p - 1);
}

/**
 * 解析 AutoEq 的 ParametricEQ.txt（Equalizer APO 格式），例如：
 *   Preamp: -6.2 dB
 *   Filter 1: ON LSC Fc 105 Hz Gain 5.5 dB Q 0.70
 *   Filter 2: ON PK Fc 2240 Hz Gain -3.1 dB Q 1.41
 * 关闭（OFF）的滤波器直接忽略；不支持的类型和超出范围的参数计入 skipped。
 */
export function parseParametricEq(text: string): ParsedProfile {
  const filters: EqFilter[] = [];
  let preamp: number | null = null;
  let skipped = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const pre = PREAMP_RE.exec(line);
    if (pre) {
      preamp = Number(pre[1]);
      continue;
    }
    if (!/^Filter/i.test(line)) continue;
    const m = FILTER_RE.exec(line);
    if (!m) {
      skipped += 1;
      continue;
    }
    if (m[1].toUpperCase() === "OFF") continue;
    const type = TYPE_MAP[m[2].toUpperCase()];
    const freq = Number(m[3]);
    const gain = m[4] != null ? Number(m[4]) : 0;
    const q = m[5] != null ? Number(m[5]) : m[6] != null ? bandwidthToQ(Number(m[6])) : Math.SQRT1_2;
    const valid =
      type && freq >= 10 && freq <= 24000 && Math.abs(gain) <= 30 && q > 0.05 && q <= 20 && filters.length < MAX_FILTERS;
    if (!valid) {
      skipped += 1;
      continue;
    }
    filters.push({ type, freq, gain, q });
  }
  return { filters, preamp, skipped };
}

/** "Sennheiser HD 600 ParametricEQ.txt" → "Sennheiser HD 600"。 */
export function profileNameFromFile(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, "").replace(/\s*parametric\s*eq\s*$/i, "").trim();
  return base || "耳机校正";
}

// ---- 读写保存的设置 ----

function isFilter(v: unknown): v is EqFilter {
  if (!v || typeof v !== "object") return false;
  const f = v as Record<string, unknown>;
  return (
    typeof f.type === "string" &&
    Object.values(TYPE_MAP).includes(f.type as EqFilterType) &&
    [f.freq, f.gain, f.q].every((n) => typeof n === "number" && Number.isFinite(n)) &&
    (f.freq as number) > 0 &&
    (f.q as number) > 0
  );
}

/** 校验从 localStorage 读出的设置，坏掉的部分换成默认值。 */
export function sanitizeEqSettings(raw: unknown): EqSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_EQ, bands: DEFAULT_EQ.bands.slice() };
  const r = raw as Record<string, unknown>;
  const bandsOk =
    Array.isArray(r.bands) &&
    r.bands.length === GRAPHIC_FREQS.length &&
    r.bands.every((b) => typeof b === "number" && Number.isFinite(b));
  const bands = bandsOk ? (r.bands as number[]).map((b) => clamp(b, -BAND_LIMIT, BAND_LIMIT)) : DEFAULT_EQ.bands.slice();
  let headphone: HeadphoneProfile | null = null;
  const hp = r.headphone as Record<string, unknown> | null | undefined;
  if (hp && typeof hp === "object" && Array.isArray(hp.filters)) {
    const filters = hp.filters.filter(isFilter).slice(0, MAX_FILTERS);
    if (filters.length) headphone = { name: typeof hp.name === "string" && hp.name ? hp.name : "耳机校正", filters };
  }
  return {
    enabled: r.enabled === true,
    bands,
    preset: bandsOk && typeof r.preset === "string" ? r.preset : "flat",
    headphone,
    headphoneOn: r.headphoneOn !== false,
  };
}
