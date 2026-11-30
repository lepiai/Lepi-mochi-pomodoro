import type { UnlistenFn } from "@tauri-apps/api/event";

export type Cleanup = UnlistenFn;

/** 统一收口 Tauri 事件名，避免拼写漂移 */
export const EVT = {
  tick: "timer://tick",
  finished: "timer://finished",
  say: "pet://say",
  bubbleClear: "pet://bubble_clear",
  speaking: "pet://speaking",
  celebrate: "pet://celebrate",
  voiceChatStatus: "voice_chat://status",
  statsChanged: "stats://changed",
  settingsChanged: "settings://changed",
  tab: "panel://tab",
} as const;
