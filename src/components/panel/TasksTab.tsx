import { useState } from "react";
import { taskApi, type Task } from "../../lib/tauri";
import { useAppStore } from "../../stores/app";
import { CheckIcon, CloseIcon, PlusIcon, TargetIcon, TomatoIcon, TrashIcon } from "./icons";

export function TasksTab() {
  const tasks = useAppStore((s) => s.tasks);
  const settings = useAppStore((s) => s.settings);
  const refreshTasks = useAppStore((s) => s.refreshTasks);
  const refreshSettings = useAppStore((s) => s.refreshSettings);
  const refreshStats = useAppStore((s) => s.refreshStats);

  const [title, setTitle] = useState("");
  const [expected, setExpected] = useState(4);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [remindFor, setRemindFor] = useState<number | null>(null);
  const [remindValue, setRemindValue] = useState("");

  // "YYYY-MM-DD HH:MM:SS" <-> datetime-local 的 "YYYY-MM-DDTHH:MM"
  const toInputValue = (remindAt: string) => remindAt.slice(0, 16).replace(" ", "T");
  const toStoredValue = (input: string) => (input ? `${input.replace("T", " ")}:00` : "");
  const fmtRemind = (remindAt: string) => remindAt.slice(5, 16);

  const currentId = settings?.currentTaskId ?? null;
  const active = tasks.filter((t) => t.status === "todo");
  const done = tasks.filter((t) => t.status === "done");

  const create = async () => {
    if (!title.trim() || adding) return;
    setAdding(true);
    setError("");
    try {
      const task = await taskApi.create(title.trim(), expected);
      setTitle("");
      await refreshTasks();
      if (!currentId) {
        await taskApi.setCurrent(task.id);
        await refreshSettings();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setAdding(false);
    }
  };

  const setCurrent = async (task: Task | null) => {
    await taskApi.setCurrent(task?.id ?? null);
    await refreshSettings();
  };

  const toggleDone = async (task: Task) => {
    await taskApi.update({ ...task, status: task.status === "done" ? "todo" : "done" });
    await refreshTasks();
    await refreshStats();
  };

  const remove = async (task: Task) => {
    if (!window.confirm(`删除任务「${task.title}」？`)) return;
    await taskApi.remove(task.id);
    await refreshTasks();
    await refreshSettings();
  };

  const saveRemind = async (task: Task) => {
    const stored = toStoredValue(remindValue);
    await taskApi.update({ ...task, remindAt: stored || null });
    setRemindFor(null);
    await refreshTasks();
  };

  const clearRemind = async (task: Task) => {
    await taskApi.update({ ...task, remindAt: null });
    setRemindFor(null);
    await refreshTasks();
  };

  const openRemindEditor = (task: Task) => {
    setRemindFor((cur) => (cur === task.id ? null : task.id));
    setRemindValue(task.remindAt ? toInputValue(task.remindAt) : "");
  };

  return (
    <div className="tasks-tab">
      <div className="card task-form">
        <div className="task-input-row">
          <input
            className="text-input"
            placeholder="要专注完成什么？"
            value={title}
            maxLength={80}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void create();
            }}
          />
          <div className="mini-stepper" title="预计番茄数">
            <button onClick={() => setExpected((v) => Math.max(1, v - 1))}>−</button>
            <span>{expected}</span>
            <button onClick={() => setExpected((v) => Math.min(20, v + 1))}>＋</button>
          </div>
          <button className="add-btn" onClick={() => void create()} disabled={adding || !title.trim()}>
            <PlusIcon />
            添加
          </button>
        </div>
        {error && <p className="form-error">{error}</p>}
      </div>

      <div className="task-summary">
        <span>进行中 {active.length}</span>
        <span>已完成 {done.length}</span>
      </div>

      <div className="task-list">
        {tasks.length === 0 && (
          <div className="empty-state">
            <TomatoIcon size={32} />
            <p>还没有任务</p>
            <small>写下第一件想完成的事，团子会陪着你</small>
          </div>
        )}

        {[...active, ...done].map((task) => {
          const isCurrent = task.id === currentId;
          const dots = Math.min(task.expectedPomodoros, 8);
          return (
            <div
              key={task.id}
              className={`task-item ${isCurrent ? "is-current" : ""} ${task.status === "done" ? "is-done" : ""}`}
              onClick={() => {
                if (task.status === "todo") void setCurrent(task);
              }}
            >
              <button
                className={`check ${task.status === "done" ? "checked" : ""}`}
                title={task.status === "done" ? "标记为未完成" : "标记完成"}
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleDone(task);
                }}
              >
                {task.status === "done" && <CheckIcon />}
              </button>

              <div className="task-main">
                <div className="task-title-row">
                  <span className="task-title">{task.title}</span>
                  {isCurrent && <span className="current-badge">当前</span>}
                </div>
                <div className="task-meta">
                  <span className="pomo-dots">
                    {Array.from({ length: dots }).map((_, i) => (
                      <i key={i} className={i < task.completedPomodoros ? "done" : ""} />
                    ))}
                  </span>
                  <span>
                    {task.completedPomodoros}/{task.expectedPomodoros} 番茄
                  </span>
                  {task.remindAt && task.status === "todo" && (
                    <span
                      className={`remind-chip ${task.reminded ? "is-fired" : ""}`}
                      title={`提醒时间 ${task.remindAt}${task.reminded ? "（已提醒）" : ""}`}
                    >
                      ⏰ {fmtRemind(task.remindAt)}
                    </span>
                  )}
                </div>
                {remindFor === task.id && (
                  <div className="remind-editor" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="datetime-local"
                      className="remind-input"
                      value={remindValue}
                      onChange={(e) => setRemindValue(e.target.value)}
                    />
                    <button
                      className="add-btn small"
                      disabled={!remindValue}
                      onClick={() => void saveRemind(task)}
                    >
                      确定
                    </button>
                    {task.remindAt && (
                      <button
                        className="link-btn"
                        onClick={() => void clearRemind(task)}
                      >
                        清除
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="task-actions">
                {task.status === "todo" && (
                  <button
                    className={`icon-btn ${task.remindAt ? "is-on" : ""}`}
                    title={task.remindAt ? "修改提醒" : "设置提醒"}
                    onClick={(e) => {
                      e.stopPropagation();
                      openRemindEditor(task);
                    }}
                  >
                    ⏰
                  </button>
                )}
                {!isCurrent && task.status === "todo" && (
                  <button
                    className="icon-btn"
                    title="设为当前任务"
                    onClick={(e) => {
                      e.stopPropagation();
                      void setCurrent(task);
                    }}
                  >
                    <TargetIcon />
                  </button>
                )}
                <button
                  className="icon-btn danger"
                  title="删除任务"
                  onClick={(e) => {
                    e.stopPropagation();
                    void remove(task);
                  }}
                >
                  <TrashIcon />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {currentId !== null && (
        <button className="clear-current" onClick={() => void setCurrent(null)} title="取消当前任务">
          <CloseIcon />
          不关联任务，直接专注
        </button>
      )}
    </div>
  );
}
