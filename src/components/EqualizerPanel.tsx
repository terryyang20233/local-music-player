import { useMemo, useRef, useState } from "react";
import {
  BAND_LIMIT,
  GRAPHIC_FREQS,
  GRAPHIC_LABELS,
  PRESETS,
  logFrequencies,
  profileNameFromFile,
  responseDb,
  type EqFilter,
} from "../dsp/eq";
import type { Equalizer } from "../hooks/useEqualizer";

function formatDb(db: number): string {
  const rounded = Math.round(db * 10) / 10;
  if (rounded === 0) return "0";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded).toFixed(1).replace(/\.0$/, "")}`;
}

// ---- 频响曲线 ----

const W = 280;
const H = 128;
const X0 = 26;
const X1 = W - 4;
const Y0 = 8;
const Y1 = H - 20;
const CURVE_FREQS = logFrequencies(181);
const GRID_FREQS = [
  { f: 100, label: "100" },
  { f: 1000, label: "1k" },
  { f: 10000, label: "10k" },
];

const xOf = (f: number) => X0 + (Math.log(f / 20) / Math.log(1000)) * (X1 - X0);

function EqCurve({
  filters,
  headphone,
  sampleRate,
  dim,
}: {
  filters: EqFilter[];
  headphone: EqFilter[] | null;
  sampleRate: number;
  dim: boolean;
}) {
  const { total, hp, range } = useMemo(() => {
    const freqs = CURVE_FREQS.filter((f) => f < sampleRate / 2);
    const totalDb = responseDb(filters, freqs, sampleRate);
    const hpDb = headphone ? responseDb(headphone, freqs, sampleRate) : null;
    const peak = Math.max(...totalDb.map(Math.abs), ...(hpDb ?? []).map(Math.abs));
    const r = Math.min(24, Math.max(12, Math.ceil(peak / 6) * 6));
    const yOf = (db: number) => {
      const clamped = Math.max(-r, Math.min(r, db));
      return (Y0 + Y1) / 2 - (clamped / r) * ((Y1 - Y0) / 2);
    };
    const toPath = (dbs: number[]) =>
      dbs.map((db, i) => `${i ? "L" : "M"}${xOf(freqs[i]).toFixed(1)},${yOf(db).toFixed(1)}`).join("");
    const line = toPath(totalDb);
    const mid = yOf(0).toFixed(1);
    const area = `${line}L${xOf(freqs[freqs.length - 1]).toFixed(1)},${mid}L${xOf(freqs[0]).toFixed(1)},${mid}Z`;
    return { total: { line, area }, hp: hpDb ? toPath(hpDb) : null, range: r };
  }, [filters, headphone, sampleRate]);

  const midY = (Y0 + Y1) / 2;
  return (
    <svg className={`eq-curve ${dim ? "is-dim" : ""}`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="均衡后的频率响应">
      {[-range / 2, range / 2].map((db) => {
        const y = midY - (db / range) * ((Y1 - Y0) / 2);
        return <line key={db} className="eq-grid" x1={X0} x2={X1} y1={y} y2={y} />;
      })}
      <line className="eq-grid is-zero" x1={X0} x2={X1} y1={midY} y2={midY} />
      {GRID_FREQS.map(({ f, label }) => (
        <g key={f}>
          <line className="eq-grid" x1={xOf(f)} x2={xOf(f)} y1={Y0} y2={Y1} />
          <text className="eq-axis" x={xOf(f)} y={H - 6} textAnchor="middle">
            {label}
          </text>
        </g>
      ))}
      <text className="eq-axis" x={X0 - 4} y={Y0 + 4} textAnchor="end">
        +{range}
      </text>
      <text className="eq-axis" x={X0 - 4} y={midY + 3} textAnchor="end">
        0
      </text>
      <text className="eq-axis" x={X0 - 4} y={Y1 + 2} textAnchor="end">
        −{range}
      </text>
      <path className="eq-area" d={total.area} />
      {hp && <path className="eq-line is-headphone" d={hp} />}
      <path className="eq-line" d={total.line} />
    </svg>
  );
}

// ---- 面板 ----

type Message = { text: string; error: boolean } | null;

export function EqualizerPanel({ eq }: { eq: Equalizer }) {
  const { settings, output, comparing } = eq;
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const [message, setMessage] = useState<Message>(null);
  const off = !settings.enabled;
  const headphoneActive = settings.headphoneOn && settings.headphone ? settings.headphone.filters : null;

  const runImport = (name: string, text: string) => {
    const result = eq.importHeadphone(name, text);
    if (result.error) {
      setMessage({ text: result.error, error: true });
      return false;
    }
    const skipped = result.skipped ? `，忽略了 ${result.skipped} 行不支持的滤波器` : "";
    setMessage({ text: `已导入「${name}」${skipped}`, error: false });
    return true;
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 256 * 1024) {
      setMessage({ text: "文件太大，不像是均衡配置", error: true });
      return;
    }
    runImport(profileNameFromFile(file.name), await file.text());
  };

  let note: string;
  if (off) note = "关闭时声音不经过均衡器。";
  else if (output.identity) note = "所有频段都是 0 dB，声音保持原样。";
  else if (comparing) note = `正在听原声：音量降低 ${Math.abs(output.matchDb).toFixed(1)} dB，和均衡后一样响`;
  else if (output.preampDb < 0) note = `前级 ${formatDb(output.preampDb)} dB，避免提升后削波`;
  else note = "只有衰减，不需要前级衰减。";

  return (
    <div className="eq">
      <div className="eq-row">
        <button
          type="button"
          role="switch"
          aria-checked={settings.enabled}
          aria-label="音效"
          className={`switch ${settings.enabled ? "is-on" : ""}`}
          onClick={() => eq.setEnabled(!settings.enabled)}
        >
          <span />
        </button>
        <span className="eq-row-label">{settings.enabled ? "音效已开启" : "音效已关闭"}</span>
        <button
          type="button"
          className={`eq-ab ${comparing ? "is-on" : ""}`}
          aria-pressed={comparing}
          disabled={off || output.identity}
          title="切到原声，音量对齐到和均衡后一样响，方便公平比较"
          onClick={() => eq.setComparing(!comparing)}
        >
          对比原声
        </button>
      </div>

      <EqCurve
        filters={output.filters}
        headphone={headphoneActive}
        sampleRate={eq.sampleRate}
        dim={off || comparing}
      />
      <p className={`eq-note ${comparing ? "is-accent" : ""}`}>{note}</p>

      <div className="eq-presets" role="group" aria-label="预设">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={settings.preset === p.id ? "is-active" : ""}
            aria-pressed={settings.preset === p.id}
            disabled={off}
            onClick={() => eq.applyPreset(p.id)}
          >
            {p.label}
          </button>
        ))}
        {settings.preset === "custom" && <span className="is-active">自定义</span>}
      </div>

      <div className={`eq-bands ${off ? "is-off" : ""}`}>
        {GRAPHIC_FREQS.map((freq, i) => {
          const gain = settings.bands[i] ?? 0;
          return (
            <label key={freq} className="eq-band" title="双击归零">
              <span className="eq-band-value">{formatDb(gain)}</span>
              <input
                type="range"
                min={-BAND_LIMIT}
                max={BAND_LIMIT}
                step={0.5}
                value={gain}
                disabled={off}
                aria-label={`${GRAPHIC_LABELS[i]}Hz`}
                aria-valuetext={`${formatDb(gain)} dB`}
                onChange={(e) => eq.setBand(i, Number(e.target.value))}
                onDoubleClick={() => eq.setBand(i, 0)}
              />
              <span className="eq-band-freq">{GRAPHIC_LABELS[i]}</span>
            </label>
          );
        })}
      </div>

      <section className="eq-section" aria-label="耳机校正">
        <h4>耳机校正</h4>
        {settings.headphone ? (
          <div className="eq-hp">
            <button
              type="button"
              role="switch"
              aria-checked={settings.headphoneOn}
              aria-label="启用耳机校正"
              className={`switch is-small ${settings.headphoneOn ? "is-on" : ""}`}
              disabled={off}
              onClick={() => eq.setHeadphoneOn(!settings.headphoneOn)}
            >
              <span />
            </button>
            <span className="eq-hp-name">
              <b title={settings.headphone.name}>{settings.headphone.name}</b>
              <small>{settings.headphone.filters.length} 个滤波器 · 曲线中的虚线</small>
            </span>
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                eq.removeHeadphone();
                setMessage(null);
              }}
            >
              移除
            </button>
          </div>
        ) : (
          <p className="eq-hint">
            在{" "}
            <a href="https://autoeq.app" target="_blank" rel="noreferrer">
              AutoEq
            </a>{" "}
            找到你的耳机型号，下载 Parametric EQ 配置（ParametricEQ.txt）导入，把耳机的频响校正到目标曲线。
          </p>
        )}
        <div className="eq-import">
          <button type="button" className="ghost-btn" onClick={() => fileRef.current?.click()}>
            {settings.headphone ? "换一个文件" : "选择文件"}
          </button>
          <button type="button" className="link-btn" aria-expanded={pasting} onClick={() => setPasting((v) => !v)}>
            粘贴文本
          </button>
          <input ref={fileRef} type="file" accept=".txt,text/plain" hidden onChange={onFile} />
        </div>
        {pasting && (
          <div className="eq-paste">
            <textarea
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder={"Preamp: -6.2 dB\nFilter 1: ON LSC Fc 105 Hz Gain 5.5 dB Q 0.70\n…"}
              rows={5}
              spellCheck={false}
              aria-label="粘贴均衡配置"
            />
            <button
              type="button"
              className="ghost-btn"
              disabled={!pasted.trim()}
              onClick={() => {
                if (runImport("粘贴的配置", pasted)) {
                  setPasted("");
                  setPasting(false);
                }
              }}
            >
              导入
            </button>
          </div>
        )}
        {message && <p className={`eq-msg ${message.error ? "is-error" : ""}`}>{message.text}</p>}
      </section>
    </div>
  );
}
