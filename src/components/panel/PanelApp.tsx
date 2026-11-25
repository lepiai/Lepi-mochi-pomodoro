import { useEffect, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { EVT } from "../../lib/events";
import { uiApi, type TimerSnapshot } from "../../lib/tauri";
import { useAppStore } from "../../stores/app";
import { SettingsTab } from "./SettingsTab";
import { StatsTab } from "./StatsTab";
import { TasksTab } from "./TasksTab";
import { TimerTab } from "./TimerTab";
import { HideIcon, TomatoIcon } from "./icons";
import "../../styles/panel.css";

type Tab = "timer" | "tasks" | "stats" | "settings";

const TABS: { id: Tab; label: string }[] = [
  { id: "timer", label: "计时" },
  { id: "tasks", label: "任务" },
  { id: "stats", label: "统计" },
  { id: "settings", label: "设置" },
];

const isTab = (value: string): value is Tab => TABS.some((t) => t.id === value);

export function PanelApp() {
  const [tab, setTab] = useState<Tab>("timer");
  const init = useAppStore((s) => s.init);
  const refreshStats = useAppStore((s) => s.refreshStats);
  const refreshTasks = useAppStore((s) => s.refreshTasks);
  const refreshSettings = useAppStore((s) => s.refreshSettings);

  useEffect(() => {
    void init();

    let disposed = false;
    let unlisteners: UnlistenFn[] = [];
    void (async () => {
      const list = await Promise.all([
        listen<TimerSnapshot>(EVT.tick, (e) => useAppStore.setState({ snapshot: e.payload })),
        listen(EVT.finished, () => {
          void refreshStats();
          void refreshTasks();
        }),
        listen<string>(EVT.tab, (e) => {
          if (isTab(e.payload)) setTab(e.payload);
        }),
        listen(EVT.settingsChanged, () => void refreshSettings()),
      ]);
      if (disposed) list.forEach((fn) => fn());
      else unlisteners = list;
    })();

    return () => {
      disposed = true;
      unlisteners.forEach((fn) => fn());
    };
  }, [init, refreshSettings, refreshStats, refreshTasks]);

  // 切到任务/统计页时拉最新数据，避免面板隐藏期间数据陈旧
  useEffect(() => {
    if (tab === "tasks") {
      void refreshTasks();
      void refreshSettings();
    }
    if (tab === "stats") void refreshStats();
  }, [tab, refreshTasks, refreshStats, refreshSettings]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void uiApi.hidePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="panel-root">
      <div className="panel-shell">
        <div className="aurora aurora-one" />
        <div className="aurora aurora-two" />

        <header className="panel-head" data-tauri-drag-region>
          <div className="brand" data-tauri-drag-region>
            <div className="brand-logo">
              <TomatoIcon size={18} />
            </div>
            <div className="brand-text" data-tauri-drag-region>
              <h1 data-tauri-drag-region>团子番茄</h1>
              <span data-tauri-drag-region>MOCHI FOCUS</span>
            </div>
          </div>
          <div className="head-actions">
            <button
              className="head-btn"
              title="收起面板"
              onClick={() => void uiApi.hidePanel()}
            >
              <HideIcon />
            </button>
          </div>
        </header>

        <nav className="tabs">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={`tab ${tab === t.id ? "active" : ""}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <main className="panel-body">
          <div className="tab-content" key={tab}>
            {tab === "timer" && (
              <TimerTab onOpenTab={(next) => setTab(next)} />
            )}
            {tab === "tasks" && <TasksTab />}
            {tab === "stats" && <StatsTab />}
            {tab === "settings" && <SettingsTab />}
          </div>
        </main>

        <footer className="panel-foot">
          <span>数据保存在本机 · 离线也能用</span>
          <span className="foot-dot" />
          <span>与团子一起专注</span>
        </footer>
      </div>
    </div>
  );
}
