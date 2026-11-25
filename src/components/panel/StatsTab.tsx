import { useState } from "react";
import { dayLabel as labelFor } from "../../lib/format";
import {
  SHARE_STYLES,
  composeText,
  copyText,
  pickKind,
  renderShareCard,
  type ShareData,
  type ShareKind,
  type ShareStyle,
} from "../../lib/share-card";
import { uiApi } from "../../lib/tauri";
import { useAppStore } from "../../stores/app";
import { TomatoIcon } from "./icons";

export function StatsTab() {
  const today = useAppStore((s) => s.today);
  const week = useAppStore((s) => s.week);
  const tasks = useAppStore((s) => s.tasks);

  const [style, setStyle] = useState<ShareStyle>("毒舌");
  const [kind, setKind] = useState<ShareKind>("成就");
  const [cardUrl, setCardUrl] = useState("");
  const [shareText, setShareText] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const weekPomos = week.reduce((sum, d) => sum + d.pomodoros, 0);
  const weekMinutes = Math.round(week.reduce((sum, d) => sum + d.focusSec, 0) / 60);
  const max = Math.max(1, ...week.map((d) => d.pomodoros));
  const todayIso = week[week.length - 1]?.date;

  // 连续专注天数：从今天往前数，遇到空白天中断
  let streak = 0;
  for (let i = week.length - 1; i >= 0; i -= 1) {
    if (week[i].pomodoros > 0) streak += 1;
    else break;
  }

  // 创建超过 3 天仍未完成的任务数（分享卡"拖沓"素材）
  const now = Date.now();
  const staleTodos = tasks.filter(
    (t) => t.status === "todo" && now - new Date(t.createdAt).getTime() >= 3 * 86400_000,
  ).length;

  const buildData = (): ShareData => {
    const now2 = new Date();
    return {
      date: `${now2.getMonth() + 1}月${now2.getDate()}日`,
      pomodoros: today.pomodoros,
      focusMin: Math.round(today.focusSec / 60),
      weekPomos,
      weekMinutes,
      streak,
      staleTodos,
      weekBars: week.map((d) => d.pomodoros),
    };
  };

  const generate = async (styleOverride?: ShareStyle) => {
    const s = styleOverride ?? style;
    setBusy(true);
    setNote("");
    try {
      const data = buildData();
      const k = pickKind(data);
      setKind(k);
      const url = await renderShareCard(s, k, data);
      setCardUrl(url);
      setShareText(composeText(s, k, data));
    } catch (e) {
      setNote(`生成失败：${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const saveImage = async () => {
    if (!cardUrl) return;
    setNote("");
    try {
      // dataURL 去掉前缀 "data:image/png;base64,"
      const base64 = cardUrl.split(",")[1] ?? "";
      const saved = await uiApi.saveShareCard(base64, `团子番茄分享卡-${kind}-${style}`);
      setNote(`已保存：${saved}`);
    } catch (e) {
      setNote(`保存失败：${String(e)}`);
    }
  };

  const copy = async () => {
    if (!shareText) return;
    const ok = await copyText(shareText);
    setNote(ok ? "文案已复制，去粘贴吧～" : "复制失败，请手动选择文本复制");
  };

  return (
    <div className="stats-tab">
      <div className="stat-cards">
        <div className="stat-card focus">
          <TomatoIcon size={26} />
          <span className="stat-num">{today.pomodoros}</span>
          <span className="stat-label">今日番茄</span>
        </div>
        <div className="stat-card calm">
          <span className="stat-num">{Math.round(today.focusSec / 60)}</span>
          <span className="stat-label">今日专注分钟</span>
        </div>
      </div>

      <div className="card chart-card">
        <div className="chart-head">
          <div>
            <span className="eyebrow">最近 7 天</span>
            <p className="chart-summary">
              {weekPomos} 个番茄 · {weekMinutes} 分钟
            </p>
          </div>
          <span className="streak">{streak > 0 ? `连续 ${streak} 天` : "等待第一个番茄"}</span>
        </div>

        <div className="bar-chart">
          {week.map((d) => {
            const height = d.pomodoros === 0 ? 3 : Math.max(10, (d.pomodoros / max) * 100);
            const isToday = d.date === todayIso;
            return (
              <div className="bar-col" key={d.date} title={`${d.date} · ${d.pomodoros} 个番茄`}>
                <span className="bar-value">{d.pomodoros > 0 ? d.pomodoros : ""}</span>
                <div className={`bar-track ${isToday ? "today" : ""}`}>
                  <div className="bar-fill" style={{ height: `${height}%` }} />
                </div>
                <span className={`bar-label ${isToday ? "today" : ""}`}>
                  {labelFor(d.date)}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="stats-note">
        <span className="note-line" />
        只有自然完成的专注番茄会被记录，跳过不计入。
      </div>

      <div className="card share-card">
        <h3 className="section-title">分享卡</h3>
        <div className="style-chips">
          {SHARE_STYLES.map((s) => (
            <button
              key={s}
              className={s === style ? "active" : ""}
              onClick={() => {
                setStyle(s);
                void generate(s);
              }}
            >
              {s}
            </button>
          ))}
        </div>

        {cardUrl ? (
          <div className="share-preview">
            <img src={cardUrl} alt={`分享卡预览 · ${kind}`} />
            <pre className="share-copy-text">{shareText}</pre>
          </div>
        ) : (
          <p className="shortcut-tip">
            根据今日数据自动选卡：达标出「成就卡」，有三天没动的待办出「拖沓卡」，今天没番茄出「无用功卡」。选个口吻生成吧。
          </p>
        )}

        <div className="share-actions">
          <button className="test-btn" onClick={() => void generate()} disabled={busy}>
            {busy ? "生成中…" : cardUrl ? "重新生成" : "生成分享卡"}
          </button>
          <button className="test-btn" onClick={() => void saveImage()} disabled={!cardUrl}>
            保存图片
          </button>
          <button className="test-btn" onClick={() => void copy()} disabled={!shareText}>
            复制文案
          </button>
        </div>
        {note && <p className="share-note">{note}</p>}
      </div>
    </div>
  );
}
