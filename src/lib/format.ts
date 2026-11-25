import type { Phase, TimerStatus } from "./tauri";

export function formatSeconds(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export const phaseLabel: Record<Phase, string> = {
  focus: "专注",
  short_break: "短休息",
  long_break: "长休息",
};

export const phaseHint: Record<Phase, string> = {
  focus: "把注意力收回来，慢慢开始",
  short_break: "起身喝口水，看看远处",
  long_break: "伸个懒腰，好好放松一会儿",
};

export const statusLabel: Record<TimerStatus, string> = {
  idle: "未开始",
  running: "进行中",
  paused: "已暂停",
};

export function todayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const WEEK = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

export function dayLabel(iso: string): string {
  const today = todayKey(new Date());
  if (iso === today) return "今天";
  const d = new Date(`${iso}T00:00:00`);
  return WEEK[d.getDay()] ?? iso.slice(5);
}
