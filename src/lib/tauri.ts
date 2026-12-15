import { invoke } from "@tauri-apps/api/core";

export type Phase = "focus" | "short_break" | "long_break";
export type TimerStatus = "idle" | "running" | "paused";

export interface TimerSnapshot {
  phase: Phase;
  status: TimerStatus;
  remainingSec: number;
  totalSec: number;
  focusInCycle: number;
}

export interface Task {
  id: number;
  title: string;
  expectedPomodoros: number;
  completedPomodoros: number;
  status: "todo" | "done";
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  remindAt: string | null;
  reminded: boolean;
}

export interface TodayStats {
  pomodoros: number;
  focusSec: number;
}

export interface DailyStat {
  date: string;
  pomodoros: number;
  focusSec: number;
}

export interface Shortcut {
  name: string;
  path: string;
}

export interface Settings {
  durations: { focusMin: number; shortMin: number; longMin: number };
  longBreakEvery: number;
  behavior: { autoContinue: boolean; alwaysOnTop: boolean };
  sound: { enabled: boolean; volume: number };
  voice: { enabled: boolean; voice: string; rate: number };
  translate: {
    enabled: boolean;
    endpoint: string;
    model: string;
    apiKey: string;
  };
  voiceChat: {
    enabled: boolean;
    style: "companion" | "concise" | "expert";
    expertDomain: string;
    ttsOnlineFirst: boolean;
    comfyUrl: string;
    voiceCompanion: string;
    voiceConcise: string;
    voiceExpert: string;
  };
  pet: { scale: number; opacity: number; skin: "lepi" | "mochi" };
  window: { x: number | null; y: number | null };
  currentTaskId: number | null;
  shortcuts: Shortcut[];
}

export const timerApi = {
  start: () => invoke<TimerSnapshot>("timer_start"),
  pause: () => invoke<TimerSnapshot>("timer_pause"),
  toggle: () => invoke<TimerSnapshot>("timer_toggle"),
  reset: () => invoke<TimerSnapshot>("timer_reset"),
  skip: () => invoke<TimerSnapshot>("timer_skip"),
  snapshot: () => invoke<TimerSnapshot>("timer_snapshot"),
  setPhase: (phase: Phase) => invoke<TimerSnapshot>("timer_set_phase", { phase }),
};

export const taskApi = {
  list: () => invoke<Task[]>("task_list"),
  create: (title: string, expectedPomodoros: number) =>
    invoke<Task>("task_create", { title, expectedPomodoros }),
  update: (task: Task) => invoke<void>("task_update", { task }),
  remove: (id: number) => invoke<void>("task_delete", { id }),
  setCurrent: (id: number | null) => invoke<void>("task_set_current", { id }),
};

export const statsApi = {
  today: () => invoke<TodayStats>("stats_today"),
  week: () => invoke<DailyStat[]>("stats_week"),
};

export const settingsApi = {
  get: () => invoke<Settings>("settings_get"),
  save: (settings: Settings) => invoke<void>("settings_save", { settings }),
  saveWindow: (x: number, y: number) =>
    invoke<void>("settings_save_window", { x, y }),
  // 音色/语速立即生效：切换音色和试听时单独落盘，不触发整表刷新
  saveVoice: (voice: string, rate: number) =>
    invoke<void>("settings_save_voice", { voice, rate }),
  // 翻译配置立即生效
  saveTranslate: (translate: Settings["translate"]) =>
    invoke<void>("settings_save_translate", { translate }),
  // 拉取当前翻译状态：mount 时调用，兜底 setup 阶段错过的 translate://status 事件
  translateStatusGet: () =>
    invoke<{
      enabled: boolean;
      lastKind: string;
      lastText: string;
    }>("translate_status_get"),
  // 语音对话：整表保存时 voiceChat 随 Settings 一起落盘；这里提供单独即时生效的命令
  saveVoiceChat: (voiceChat: Settings["voiceChat"]) =>
    invoke<void>("settings_save_voice_chat", { voiceChat }),
  voiceChatSetEnabled: (enabled: boolean) =>
    invoke<void>("voice_chat_set_enabled", { enabled }),
  voiceChatSetStyle: (style: string) =>
    invoke<string>("voice_chat_set_style", { style }),
  voiceChatClear: () => invoke<void>("voice_chat_clear"),
  // 设置面板：探测当前填写的本地 ComfyUI 地址是否可用
  voiceChatComfyTest: () => invoke<string>("voice_chat_comfy_test"),
  // 面板测试按钮：点一下开始录音、再点一下结束，绕开全局快捷键
  voiceChatRecordToggle: () => invoke<boolean>("voice_chat_record_toggle"),
  voiceChatStatus: () =>
    invoke<{
      enabled: boolean;
      style: string;
      recording: boolean;
      busy: boolean;
      historyLen: number;
    }>("voice_chat_get_status"),
};

export interface VoiceReport {
  engine: string;
  voice: string;
  ms: number;
}

export const uiApi = {
  showPanel: (tab?: string) => invoke<void>("panel_show", { tab: tab ?? null }),
  hidePanel: () => invoke<void>("panel_hide"),
  quit: () => invoke<void>("app_quit"),
  petLine: (kind: string) => invoke<string>("pet_line", { kind }),
  setDragging: (dragging: boolean) =>
    invoke<void>("pet_set_dragging", { dragging }),
  setInteractive: (on: boolean) =>
    invoke<void>("pet_set_interactive", { on }),
  voiceTest: () => invoke<VoiceReport>("voice_test"),
  about: () => invoke<void>("about_show"),
  launchApp: (path: string) => invoke<void>("launch_app", { path }),
  saveShareCard: (dataBase64: string, fileName: string) =>
    invoke<string>("share_card_save", { dataBase64, fileName }),
  // 测试翻译：给一段文本让后端翻译并播报（不走剪贴板）
  translateTest: (text: string) => invoke<string>("translate_text", { text }),
};
