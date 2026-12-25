import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BAND_LIMIT,
  DEFAULT_SAMPLE_RATE,
  PRESETS,
  eqOutput,
  parseParametricEq,
  sanitizeEqSettings,
  type EqMix,
  type EqSettings,
} from "../dsp/eq";

const EQ_KEY = "changji.eq";

function loadSettings(): EqSettings {
  try {
    return sanitizeEqSettings(JSON.parse(localStorage.getItem(EQ_KEY) || "null"));
  } catch {
    return sanitizeEqSettings(null);
  }
}

/**
 * 均衡器状态：设置存在 localStorage，变化时把算好的滤波器链和通路音量交给播放器。
 * sampleRate 为 null 表示音频图还没建好，先按默认采样率计算。
 */
export function useEqualizer(sampleRate: number | null, apply: (mix: EqMix) => void) {
  const [settings, setSettings] = useState<EqSettings>(loadSettings);
  const [comparingState, setComparing] = useState(false);
  // 均衡器关闭时没有可比的，对比自动失效
  const comparing = comparingState && settings.enabled;
  const rate = sampleRate ?? DEFAULT_SAMPLE_RATE;

  const output = useMemo(() => eqOutput(settings, rate, comparing), [settings, rate, comparing]);

  useEffect(() => {
    apply(output);
  }, [apply, output]);

  useEffect(() => {
    try {
      localStorage.setItem(EQ_KEY, JSON.stringify(settings));
    } catch {
      /* 存不下就算了 */
    }
  }, [settings]);

  const setEnabled = useCallback((enabled: boolean) => {
    setSettings((s) => ({ ...s, enabled }));
    if (!enabled) setComparing(false);
  }, []);

  const setBand = useCallback((index: number, gain: number) => {
    const value = Math.min(BAND_LIMIT, Math.max(-BAND_LIMIT, Math.round(gain * 2) / 2));
    setSettings((s) => ({ ...s, preset: "custom", bands: s.bands.map((b, i) => (i === index ? value : b)) }));
  }, []);

  const applyPreset = useCallback((id: string) => {
    const preset = PRESETS.find((p) => p.id === id);
    if (preset) setSettings((s) => ({ ...s, preset: id, bands: preset.bands.slice() }));
  }, []);

  /** 导入耳机校正。error 为 null 表示成功；skipped 是被忽略的行数（不支持的滤波器类型等）。 */
  const importHeadphone = useCallback((name: string, text: string): { error: string | null; skipped: number } => {
    const parsed = parseParametricEq(text);
    if (parsed.filters.length === 0) {
      return { error: "没有读到可用的滤波器。需要 AutoEq 的 ParametricEQ.txt（Equalizer APO 格式）。", skipped: parsed.skipped };
    }
    setSettings((s) => ({ ...s, enabled: true, headphone: { name, filters: parsed.filters }, headphoneOn: true }));
    return { error: null, skipped: parsed.skipped };
  }, []);

  const setHeadphoneOn = useCallback((on: boolean) => setSettings((s) => ({ ...s, headphoneOn: on })), []);
  const removeHeadphone = useCallback(() => setSettings((s) => ({ ...s, headphone: null })), []);

  // 返回值保持引用稳定，用到它的 memo 组件不会每次都重渲染
  return useMemo(
    () => ({
      settings,
      output,
      sampleRate: rate,
      comparing,
      setComparing,
      setEnabled,
      setBand,
      applyPreset,
      importHeadphone,
      setHeadphoneOn,
      removeHeadphone,
    }),
    [settings, output, rate, comparing, setEnabled, setBand, applyPreset, importHeadphone, setHeadphoneOn, removeHeadphone],
  );
}

export type Equalizer = ReturnType<typeof useEqualizer>;
