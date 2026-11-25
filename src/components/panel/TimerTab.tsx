import { formatSeconds, phaseHint, phaseLabel, statusLabel } from "../../lib/format";
import { timerApi } from "../../lib/tauri";
import { useAppStore } from "../../stores/app";
import { TimerRing } from "./TimerRing";
import { PlayIcon, PauseIcon, ResetIcon, SkipIcon } from "./icons";

export function TimerTab({ onOpenTab }: { onOpenTab: (tab: "tasks" | "stats") => void }) {
  const snapshot = useAppStore((s) => s.snapshot);
  const settings = useAppStore((s) => s.settings);
  const today = useAppStore((s) => s.today);
  const currentTask = useAppStore((s) => {
    const id = s.settings?.currentTaskId;
    if (!id) return null;
    return s.tasks.find((t) => t.id === id) ?? null;
  });

  const phase = snapshot?.phase ?? "focus";
  const status = snapshot?.status ?? "idle";
  const running = status === "running";
  const remaining = snapshot?.remainingSec ?? (settings?.durations.focusMin ?? 25) * 60;
  const cycleSize = settings?.longBreakEvery ?? 4;
  const cycleDone = snapshot?.focusInCycle ?? 0;
  const ratio = currentTask
    ? Math.min(1, currentTask.completedPomodoros / Math.max(1, currentTask.expectedPomodoros))
    : 0;

  const apply = async (fn: () => Promise<import("../../lib/tauri").TimerSnapshot>) => {
    const next = await fn();
    useAppStore.setState({ snapshot: next });
  };

  return (
    <div className="timer-tab">
      <div className="timer-hero" data-phase={phase}>
        <span className={`phase-chip phase-${phase}`}>
          <i />
          {phaseLabel[phase]}
          <em>{statusLabel[status]}</em>
        </span>
        <div className="ring-wrap">
          <TimerRing snapshot={snapshot} focusSize={Math.min(cycleSize, 8)} />
          <div className="ring-center">
            <span className="ring-time">{formatSeconds(remaining)}</span>
            <span className="ring-sub">{phaseHint[phase]}</span>
          </div>
        </div>

        <div className="cycle-row">
          <span className="cycle-label">本轮进度</span>
          {Array.from({ length: Math.min(cycleSize, 8) }).map((_, i) => (
            <i key={i} className={i < cycleDone ? "done" : ""} />
          ))}
          <span className="cycle-num">
            {cycleDone}/{cycleSize}
          </span>
        </div>

        <div className="controls">
          <button
            className="ctrl-ghost"
            title="重置当前阶段"
            onClick={() => void apply(timerApi.reset)}
          >
            <ResetIcon />
          </button>
          <button
            className={`ctrl-primary ${running ? "is-pause" : ""}`}
            onClick={() => void apply(timerApi.toggle)}
          >
            {running ? <PauseIcon /> : <PlayIcon />}
            {running ? "暂停" : status === "paused" ? "继续专注" : "开始专注"}
          </button>
          <button
            className="ctrl-ghost"
            title="跳到下一阶段"
            onClick={() => void apply(timerApi.skip)}
          >
            <SkipIcon />
          </button>
        </div>
      </div>

      <div className="today-strip">
        <button className="mini-stat" onClick={() => onOpenTab("stats")}>
          <span className="mini-stat-num">{today.pomodoros}</span>
          <span className="mini-stat-label">今日番茄</span>
        </button>
        <button className="mini-stat" onClick={() => onOpenTab("stats")}>
          <span className="mini-stat-num">{Math.round(today.focusSec / 60)}</span>
          <span className="mini-stat-label">专注分钟</span>
        </button>
        <button className="mini-stat" onClick={() => onOpenTab("tasks")}>
          <span className="mini-stat-num">
            {currentTask ? `${currentTask.completedPomodoros}/${currentTask.expectedPomodoros}` : "—"}
          </span>
          <span className="mini-stat-label">当前任务</span>
        </button>
      </div>

      <div className="card current-task-card">
        <div className="current-task-head">
          <span className="eyebrow">当前任务</span>
          <button className="link-btn" onClick={() => onOpenTab("tasks")}>
            任务列表
          </button>
        </div>
        {currentTask ? (
          <>
            <div className="current-task-title">{currentTask.title}</div>
            <div className="progress-line">
              <div className="progress-fill" style={{ width: `${ratio * 100}%` }} />
            </div>
            <div className="current-task-meta">
              <span>已完成 {currentTask.completedPomodoros} 个番茄</span>
              <span>预计 {currentTask.expectedPomodoros} 个</span>
            </div>
          </>
        ) : (
          <button className="empty-inline" onClick={() => onOpenTab("tasks")}>
            还没有选择任务，点这里挑一个开始吧
          </button>
        )}
      </div>
    </div>
  );
}
