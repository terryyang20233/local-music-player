import { describe, expect, it } from "vitest";
import {
  DEFAULT_EQ,
  GRAPHIC_FREQS,
  bandwidthToQ,
  eqOutput,
  filterGainDb,
  graphicFilters,
  loudnessOffsetDb,
  parseParametricEq,
  preampDb,
  profileNameFromFile,
  sanitizeEqSettings,
  usesNativeBiquad,
  type EqFilter,
  type EqSettings,
} from "../src/dsp/eq";

const SR = 48000;
const flatBands = () => GRAPHIC_FREQS.map(() => 0);
const settings = (over: Partial<EqSettings> = {}): EqSettings => ({ ...DEFAULT_EQ, bands: flatBands(), ...over });

describe("filterGainDb", () => {
  it("峰值滤波器在中心频率上等于设定增益，远处接近 0", () => {
    const f: EqFilter = { type: "peaking", freq: 1000, gain: 6, q: 1.41 };
    expect(filterGainDb(f, 1000, SR)).toBeCloseTo(6, 3);
    expect(filterGainDb(f, 30, SR)).toBeCloseTo(0, 1);
    expect(filterGainDb(f, 15000, SR)).toBeCloseTo(0, 1);
  });

  it("低架提升低频，高架提升高频，转折频率处约一半", () => {
    const low: EqFilter = { type: "lowshelf", freq: 200, gain: 8, q: Math.SQRT1_2 };
    expect(filterGainDb(low, 20, SR)).toBeCloseTo(8, 1);
    expect(filterGainDb(low, 200, SR)).toBeCloseTo(4, 1);
    expect(filterGainDb(low, 10000, SR)).toBeCloseTo(0, 1);
    const high: EqFilter = { type: "highshelf", freq: 5000, gain: -6, q: Math.SQRT1_2 };
    expect(filterGainDb(high, 20000, SR)).toBeCloseTo(-6, 0);
    expect(filterGainDb(high, 100, SR)).toBeCloseTo(0, 1);
  });

  it("低通在截止频率处为 -3 dB", () => {
    const lp: EqFilter = { type: "lowpass", freq: 1000, gain: 0, q: Math.SQRT1_2 };
    expect(filterGainDb(lp, 1000, SR)).toBeCloseTo(-3.01, 1);
    expect(filterGainDb(lp, 50, SR)).toBeCloseTo(0, 1);
  });
});

describe("usesNativeBiquad", () => {
  it("峰值和斜率为 1 的架式滤波器用 BiquadFilterNode，其余用 IIR", () => {
    expect(usesNativeBiquad({ type: "peaking", freq: 1000, gain: 3, q: 4 })).toBe(true);
    expect(usesNativeBiquad({ type: "lowshelf", freq: 100, gain: 3, q: 0.7 })).toBe(true);
    expect(usesNativeBiquad({ type: "lowshelf", freq: 100, gain: 3, q: 1.2 })).toBe(false);
    expect(usesNativeBiquad({ type: "highpass", freq: 30, gain: 0, q: 0.7 })).toBe(false);
  });
});

describe("前级衰减与响度对齐", () => {
  it("没有提升时不需要衰减", () => {
    expect(preampDb(graphicFilters(flatBands()), SR)).toBe(0);
    const cuts = graphicFilters(flatBands().map((_, i) => (i === 5 ? -6 : 0)));
    expect(preampDb(cuts, SR)).toBe(0);
  });

  it("衰减量等于最高提升", () => {
    const boost = graphicFilters(flatBands().map((_, i) => (i === 5 ? 6 : 0)));
    expect(preampDb(boost, SR)).toBeCloseTo(-6, 1);
  });

  it("对齐后的响度介于前级衰减和原电平之间", () => {
    const filters = graphicFilters(flatBands().map((_, i) => (i === 0 ? 6 : 0)));
    const pre = preampDb(filters, SR);
    const match = loudnessOffsetDb(filters, pre, SR);
    expect(match).toBeLessThan(0);
    expect(match).toBeGreaterThan(pre);
  });
});

describe("eqOutput", () => {
  const boosted = flatBands().map((_, i) => (i === 7 ? 4 : 0));

  it("关闭时只走直通", () => {
    const out = eqOutput(settings({ enabled: false, bands: boosted }), SR, false);
    expect(out.wet).toBe(0);
    expect(out.dry).toBe(1);
  });

  it("全部 0 dB 时即使开启也直通", () => {
    const out = eqOutput(settings({ enabled: true }), SR, false);
    expect(out.identity).toBe(true);
    expect(out).toMatchObject({ wet: 0, dry: 1, preampDb: 0 });
  });

  it("开启时只走均衡通路，并带上前级衰减", () => {
    const out = eqOutput(settings({ enabled: true, bands: boosted }), SR, false);
    expect(out.dry).toBe(0);
    expect(out.preampDb).toBeCloseTo(-4, 1);
    expect(out.wet).toBeCloseTo(10 ** (out.preampDb / 20), 6);
  });

  it("对比原声时直通通路降到对齐后的音量", () => {
    const out = eqOutput(settings({ enabled: true, bands: boosted }), SR, true);
    expect(out.wet).toBe(0);
    expect(out.dry).toBeLessThan(1);
    expect(out.dry).toBeCloseTo(10 ** (out.matchDb / 20), 6);
  });

  it("耳机校正排在图示均衡之前，关掉后不参与", () => {
    const headphone = { name: "HD 600", filters: [{ type: "peaking" as const, freq: 3000, gain: -3, q: 2 }] };
    const on = eqOutput(settings({ enabled: true, headphone, headphoneOn: true }), SR, false);
    expect(on.filters[0]).toEqual(headphone.filters[0]);
    expect(on.filters).toHaveLength(GRAPHIC_FREQS.length + 1);
    const off = eqOutput(settings({ enabled: true, headphone, headphoneOn: false }), SR, false);
    expect(off.filters).toHaveLength(GRAPHIC_FREQS.length);
  });
});

describe("parseParametricEq", () => {
  const AUTOEQ = `Preamp: -6.4 dB
Filter 1: ON LSC Fc 105 Hz Gain 5.5 dB Q 0.70
Filter 2: ON PK Fc 2240 Hz Gain -3.1 dB Q 1.41
Filter 3: ON HSC Fc 10000 Hz Gain -2.0 dB Q 0.70
Filter 4: OFF PK Fc 500 Hz Gain 2 dB Q 1
`;

  it("读取 AutoEq 的配置，忽略关闭的滤波器", () => {
    const parsed = parseParametricEq(AUTOEQ);
    expect(parsed.preamp).toBe(-6.4);
    expect(parsed.skipped).toBe(0);
    expect(parsed.filters).toEqual([
      { type: "lowshelf", freq: 105, gain: 5.5, q: 0.7 },
      { type: "peaking", freq: 2240, gain: -3.1, q: 1.41 },
      { type: "highshelf", freq: 10000, gain: -2, q: 0.7 },
    ]);
  });

  it("支持 Windows 换行、没有编号和以倍频程表示的带宽", () => {
    const parsed = parseParametricEq("Filter: ON PK Fc 1000 Hz Gain 3 dB BW Oct 1\r\nFilter 2: ON HP Fc 20 Hz\r\n");
    expect(parsed.filters[0].q).toBeCloseTo(bandwidthToQ(1), 6);
    expect(parsed.filters[0].q).toBeCloseTo(1.414, 2);
    expect(parsed.filters[1]).toEqual({ type: "highpass", freq: 20, gain: 0, q: Math.SQRT1_2 });
  });

  it("不支持的类型和越界参数计入 skipped", () => {
    const parsed = parseParametricEq(
      "Filter 1: ON NO Fc 50 Hz\nFilter 2: ON PK Fc 5 Hz Gain 2 dB Q 1\nFilter 3: ON PK Fc 100 Hz Gain 2 dB Q 1",
    );
    expect(parsed.skipped).toBe(2);
    expect(parsed.filters).toHaveLength(1);
  });

  it("不是均衡配置时一个滤波器都读不到", () => {
    expect(parseParametricEq("hello\nworld").filters).toEqual([]);
  });
});

describe("profileNameFromFile", () => {
  it("去掉扩展名和 ParametricEQ 后缀", () => {
    expect(profileNameFromFile("Sennheiser HD 600 ParametricEQ.txt")).toBe("Sennheiser HD 600");
    expect(profileNameFromFile("my-eq.txt")).toBe("my-eq");
    expect(profileNameFromFile("ParametricEQ.txt")).toBe("耳机校正");
  });
});

describe("sanitizeEqSettings", () => {
  it("读不到或格式不对时用默认值", () => {
    expect(sanitizeEqSettings(null)).toEqual(DEFAULT_EQ);
    expect(sanitizeEqSettings({ bands: [1, 2, 3] }).bands).toEqual(DEFAULT_EQ.bands);
  });

  it("增益超出范围时截断，坏掉的耳机滤波器被丢弃", () => {
    const s = sanitizeEqSettings({
      enabled: true,
      bands: GRAPHIC_FREQS.map(() => 40),
      preset: "custom",
      headphone: { name: "X", filters: [{ type: "peaking", freq: 100, gain: 2, q: 1 }, { type: "bogus" }] },
      headphoneOn: false,
    });
    expect(s.enabled).toBe(true);
    expect(s.bands.every((b) => b === 12)).toBe(true);
    expect(s.headphone?.filters).toHaveLength(1);
    expect(s.headphoneOn).toBe(false);
  });
});
