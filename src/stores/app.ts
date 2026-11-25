import { create } from "zustand";
import {
  settingsApi,
  statsApi,
  taskApi,
  timerApi,
  type DailyStat,
  type Settings,
  type Task,
  type TimerSnapshot,
  type TodayStats,
} from "../lib/tauri";

interface AppStore {
  settings: Settings | null;
  snapshot: TimerSnapshot | null;
  tasks: Task[];
  today: TodayStats;
  week: DailyStat[];
  busy: boolean;
  init: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  refreshTasks: () => Promise<void>;
  refreshStats: () => Promise<void>;
  applySettings: (next: Settings) => Promise<void>;
  currentTask: () => Task | null;
}

const EMPTY_TODAY: TodayStats = { pomodoros: 0, focusSec: 0 };

export const useAppStore = create<AppStore>((set, get) => ({
  settings: null,
  snapshot: null,
  tasks: [],
  today: EMPTY_TODAY,
  week: [],
  busy: false,

  init: async () => {
    // 启动初期后端可能还没就绪（窗口先于 state 管理创建），重试几次避免面板卡在空数据
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const [settings, snapshot] = await Promise.all([
          settingsApi.get(),
          timerApi.snapshot(),
        ]);
        set({ settings, snapshot });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    await Promise.all([get().refreshTasks(), get().refreshStats()]).catch(
      () => undefined,
    );
  },

  refreshSettings: async () => set({ settings: await settingsApi.get() }),

  refreshTasks: async () => set({ tasks: await taskApi.list() }),

  refreshStats: async () => {
    const [today, week] = await Promise.all([statsApi.today(), statsApi.week()]);
    set({ today, week });
  },

  applySettings: async (next) => {
    set({ busy: true });
    try {
      await settingsApi.save(next);
      set({ settings: await settingsApi.get() });
    } finally {
      set({ busy: false });
    }
  },

  currentTask: () => {
    const { settings, tasks } = get();
    if (!settings?.currentTaskId) return null;
    return tasks.find((t) => t.id === settings.currentTaskId) ?? null;
  },
}));
