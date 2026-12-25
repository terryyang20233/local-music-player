import { memo, useState } from "react";
import { coverUrl, formatTime } from "../api";
import { CoverArt } from "./CoverArt";
import { EqualizerPanel } from "./EqualizerPanel";
import { LyricsPanel } from "./LyricsPanel";
import type { Equalizer } from "../hooks/useEqualizer";
import type { PlayMode, Track, UpcomingItem } from "../types";

const MODE_HINT: Record<PlayMode, string> = {
  "repeat-all": "按列表顺序",
  "repeat-one": "切歌后按顺序",
  "repeat-artist": "同一歌手",
  shuffle: "随机队列",
  smart: "按你的口味挑选",
};

type Props = {
  items: UpcomingItem[];
  mode: PlayMode;
  current: Track | null;
  onPlay: (track: Track) => void;
  onMenu: (e: React.MouseEvent, track: Track, queued: boolean) => void;
  subscribeTime: (listener: () => void) => () => void;
  getTime: () => number;
  onSeek: (t: number) => void;
  eq: Equalizer;
};

type Tab = "next" | "lyrics" | "eq";
const TABS: { id: Tab; label: string }[] = [
  { id: "next", label: "即将播放" },
  { id: "lyrics", label: "歌词" },
  { id: "eq", label: "音效" },
];

export const UpcomingPanel = memo(function UpcomingPanel({
  items,
  mode,
  current,
  onPlay,
  onMenu,
  subscribeTime,
  getTime,
  onSeek,
  eq,
}: Props) {
  const [tab, setTab] = useState<Tab>("next");
  const hint = MODE_HINT[mode];
  let sub: string;
  if (tab === "next") sub = hint;
  else if (tab === "eq") sub = "均衡器与耳机校正";
  else sub = current ? `${current.title} · ${current.artist}` : "　";

  return (
    <aside className="upcoming" aria-label="即将播放、歌词与音效">
      <div className="upcoming-head">
        <div className="tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={tab === t.id ? "is-active" : ""}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <p className="sub">{sub}</p>
      </div>

      {tab === "eq" ? (
        <EqualizerPanel eq={eq} />
      ) : tab === "lyrics" ? (
        <LyricsPanel track={current} subscribeTime={subscribeTime} getTime={getTime} onSeek={onSeek} />
      ) : items.length === 0 ? (
        <p className="upcoming-empty">
          {current ? "队列里没有更多歌曲" : "选一首歌开始播放后，这里会预告接下来几首"}
        </p>
      ) : (
        <ol className="upcoming-list">
          {items.map((item, i) => {
            const { track } = item;
            return (
              <li key={`${track.id}-${i}`}>
                <button
                  className={`upcoming-row ${item.queued ? "is-queued" : ""}`}
                  type="button"
                  onClick={() => onPlay(track)}
                  onContextMenu={(e) => onMenu(e, track, Boolean(item.queued))}
                >
                  <span className="upcoming-idx">{String(i + 1).padStart(2, "0")}</span>
                  <CoverArt
                    seed={`${track.album}|${track.artist}`}
                    label={track.album}
                    size="sm"
                    src={track.hasCover ? coverUrl(track.id) : null}
                  />
                  <span className="upcoming-meta">
                    <b>{track.title}</b>
                    <small>{item.reason || `${track.artist} · ${track.album}`}</small>
                  </span>
                  <span className="upcoming-time">{formatTime(track.duration)}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
});
