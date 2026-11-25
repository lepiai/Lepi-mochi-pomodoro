import { useCallback, useEffect, useRef, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { PhysicalPosition } from "@tauri-apps/api/dpi";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { EVT } from "../../lib/events";
import { formatSeconds, phaseLabel } from "../../lib/format";
import { settingsApi, timerApi, uiApi, type TimerSnapshot } from "../../lib/tauri";
import { useAppStore } from "../../stores/app";
import { LepiPet } from "./LepiPet";
import { MochiPet } from "./MochiPet";
import "../../styles/pet.css";

type Pose = "celebrate" | "pat" | null;

/** 调试用动作预览清单：点按钮 → 桌宠播放一次，随后自动恢复当前阶段状态。整块上线前删除。 */
const PREVIEW_ACTIONS: { key: string; label: string }[] = [
  { key: "idle", label: "坐姿" },
  { key: "stand", label: "站立" },
  { key: "yawn", label: "打哈欠" },
  { key: "tail", label: "快摇尾" },
  { key: "look", label: "左右看" },
  { key: "sleep", label: "趴睡" },
  { key: "sleep-breath", label: "睡呼吸" },
  { key: "run", label: "奔跑" },
  { key: "wag", label: "坐摇尾" },
  { key: "celebrate", label: "期待" },
  { key: "think", label: "思考(人)" },
];

interface SayPayload {
  text: string;
  kind: string;
}

export function PetWindow() {
  const settings = useAppStore((s) => s.settings);
  const snapshot = useAppStore((s) => s.snapshot);
  const [bubble, setBubble] = useState<{ text: string; kind: string } | null>(null);
  // 语音播报中：人形态切到对应姿态的说话循环，播完自动回到站姿/坐姿
  const [speaking, setSpeaking] = useState(false);
  const [pose, setPose] = useState<Pose>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [launchOpen, setLaunchOpen] = useState(false);
  const [launchError, setLaunchError] = useState("");
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const bubbleTimer = useRef<number | null>(null);
  const bubbleKind = useRef<string | null>(null);
  const poseTimer = useRef<number | null>(null);
  const patTimer = useRef<number | null>(null);
  const idleGreeted = useRef(false);

  const showBubble = useCallback((text: string, kind = "idle") => {
    bubbleKind.current = kind;
    setBubble({ text, kind });
    if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current);
    // 划词翻译等待提示：一直挂着，等后端翻译完成、语音开播时再清掉
    if (kind === "translate_pending") {
      bubbleTimer.current = null;
      return;
    }
    bubbleTimer.current = window.setTimeout(
      () => {
        bubbleKind.current = null;
        setBubble(null);
      },
      kind === "focus_end" || kind === "task_done" || kind === "remind" || kind === "translate_error"
        ? 7000
        : 5200,
    );
  }, []);

  const clearPendingBubble = useCallback(() => {
    if (bubbleKind.current !== "translate_pending") return;
    if (bubbleTimer.current) {
      window.clearTimeout(bubbleTimer.current);
      bubbleTimer.current = null;
    }
    bubbleKind.current = null;
    setBubble(null);
  }, []);

  const flashPose = useCallback((next: Exclude<Pose, null>, ms: number) => {
    if (poseTimer.current) window.clearTimeout(poseTimer.current);
    setPose(next);
    poseTimer.current = window.setTimeout(() => setPose(null), ms);
  }, []);

  // 初始化 + 事件订阅
  useEffect(() => {
    let disposed = false;
    let unlisteners: UnlistenFn[] = [];

    void (async () => {
      // 先订阅事件，再拉初始数据：即使首次 invoke 因启动竞态失败，后面的 tick 也能把界面救回来
      const list = await Promise.all([
        listen<TimerSnapshot>(EVT.tick, (e) =>
          useAppStore.setState({ snapshot: e.payload }),
        ),
        listen<SayPayload>(EVT.say, (e) => {
          showBubble(e.payload.text, e.payload.kind);
          // 待办提醒：站起来张望一下，把注意力抓回来
          if (e.payload.kind === "remind") {
            window.dispatchEvent(new CustomEvent("lepi:preview", { detail: "stand" }));
          }
        }),
        // 2500ms ≈ 欢呼序列 4 个完整周期（15 帧 × 42ms ≈ 630ms），结束时落在起始帧附近
        listen(EVT.celebrate, () => flashPose("celebrate", 2500)),
        listen(EVT.settingsChanged, () => void useAppStore.getState().refreshSettings()),
        listen(EVT.bubbleClear, () => clearPendingBubble()),
        listen<{ on?: boolean }>(EVT.speaking, (e) => setSpeaking(Boolean(e.payload?.on))),
        listen<{ phase: string }>(EVT.finished, (e) => {
          if (e.payload.phase === "focus") flashPose("celebrate", 2500);
        }),
      ]);
      if (disposed) {
        list.forEach((fn) => fn());
        return;
      }
      unlisteners = list;

      for (let attempt = 0; attempt < 6 && !disposed; attempt++) {
        try {
          const [nextSettings, nextSnapshot] = await Promise.all([
            settingsApi.get(),
            timerApi.snapshot(),
          ]);
          if (disposed) return;
          useAppStore.setState({ settings: nextSettings, snapshot: nextSnapshot });
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 400));
        }
      }

      window.setTimeout(async () => {
        if (disposed || idleGreeted.current) return;
        idleGreeted.current = true;
        const line = await uiApi.petLine("idle");
        showBubble(line, "idle");
      }, 1800);
    })();

    return () => {
      disposed = true;
      unlisteners.forEach((fn) => fn());
      if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current);
      if (poseTimer.current) window.clearTimeout(poseTimer.current);
      if (patTimer.current) window.clearTimeout(patTimer.current);
    };
  }, [showBubble, flashPose, clearPendingBubble]);

  // 单击 / 双击 / 拖动
  const drag = useRef({
    down: false,
    moved: false,
    // 按下后才拿得到窗口原始位置，拿到之前不做位移，避免窗口瞬移到左上角
    ready: false,
    x: 0,
    y: 0,
    wx: 0,
    wy: 0,
    dir: null as string | null,
    human: false,
    // 抓取点（窗口内 CSS 坐标）与举手帧的手掌点（窗口内 CSS 坐标）
    gx: 0,
    gy: 0,
    handX: 0,
    handY: 0,
    // 图片中心（窗口内 CSS 坐标）与当前显示高度：左右拖拽时用来把腰部对齐鼠标
    waistX: 0,
    imgH: 0,
    // 跟手基准位置（物理像素）与附加偏移：上拖时把举手的手掌送到鼠标处
    baseX: 0,
    baseY: 0,
    offX: 0,
    offY: 0,
    targetX: 0,
    targetY: 0,
    raf: 0,
    running: false,
  });
  const clickTimer = useRef<number | null>(null);
  const markAt = useRef(0);

  // 举手帧（544×800）手掌在画布中的中心，取自循环段多帧中位数
  const HAND_X = 152;
  const HAND_Y = 70;
  // 左右拖拽帧里"腰"（躯干轴）相对画布中心的水平偏移，单位与 620 高的画布一致；
  // 用来把腰部对齐到鼠标，让人看起来是被鼠标拽着腰往左右拖。
  const CANVAS_H = 620;
  const WAIST_DX: Record<string, number> = { left: -16, right: 5 };

  // 窗口位置由 rAF 统一写入：base 跟手，off 是上拖时为了让手掌贴住鼠标而加的
  // 平滑偏移。松手后 off 缓动回 0，窗口平滑落回跟手位置。
  const tick = () => {
    const d = drag.current;
    if (!d.running) return;
    const ease = d.down ? 0.24 : 0.3;
    d.offX += (d.targetX - d.offX) * ease;
    d.offY += (d.targetY - d.offY) * ease;
    if (Math.abs(d.targetX - d.offX) < 0.6) d.offX = d.targetX;
    if (Math.abs(d.targetY - d.offY) < 0.6) d.offY = d.targetY;
    void getCurrentWindow()
      .setPosition(
        new PhysicalPosition(
          Math.round(d.baseX + d.offX),
          Math.round(d.baseY + d.offY),
        ),
      )
      .catch(() => undefined);
    if (!d.down && d.offX === 0 && d.offY === 0) {
      d.running = false;
      d.raf = 0;
      return;
    }
    d.raf = window.requestAnimationFrame(tick);
  };
  const lastClickAt = useRef(0);

  const pat = useCallback(async () => {
    flashPose("pat", 900);
    const line = await uiApi.petLine("pat");
    showBubble(line, "pat");
  }, [flashPose, showBubble]);

  const randomTalk = useCallback(async () => {
    flashPose("pat", 900);
    const line = await uiApi.petLine("idle");
    showBubble(line, "idle");
  }, [flashPose, showBubble]);

  // 人物/小狗形态：只有人物形态有举手拖拽动画，小狗保持原来的跟手拖拽
  useEffect(() => {
    const onForm = (e: Event) => {
      drag.current.human = (e as CustomEvent<string>).detail === "human";
    };
    window.addEventListener("lepi:form", onForm);
    return () => window.removeEventListener("lepi:form", onForm);
  }, []);

  // 手动拖拽窗口：自己按指针位移 setPosition，这样始终能收到 pointerup，
  // 拖动期间方向状态一直保持，松手立刻恢复（原生 startDragging 会丢指针事件）。
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const d = drag.current;
    // 上一次松手后的归位动画还没跑完时直接接管，新基准从窗口当前位置重新取
    if (d.running) {
      window.cancelAnimationFrame(d.raf);
      d.running = false;
      d.raf = 0;
    }
    // 举手姿态的图片高度为舞台高 ×129%、宽高比 544:800、底边贴舞台底；
    // 据此先把"手掌"在窗口内的位置算出来，向上拖时用它对齐鼠标。
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const h = rect.height * 1.29;
    const w = h * (544 / 800);
    drag.current = {
      down: true,
      moved: false,
      ready: false,
      x: e.screenX,
      y: e.screenY,
      wx: 0,
      wy: 0,
      dir: null,
      human: d.human,
      gx: e.clientX,
      gy: e.clientY,
      handX: rect.left + (rect.width - w) / 2 + (HAND_X / 544) * w,
      handY: rect.bottom - h + (HAND_Y / 800) * h,
      waistX: rect.left + rect.width / 2,
      imgH: rect.height,
      baseX: 0,
      baseY: 0,
      offX: 0,
      offY: 0,
      targetX: 0,
      targetY: 0,
      raf: 0,
      running: false,
    };
    void getCurrentWindow()
      .outerPosition()
      .then((p) => {
        if (drag.current.x === e.screenX && drag.current.y === e.screenY) {
          drag.current.wx = p.x;
          drag.current.wy = p.y;
          drag.current.ready = true;
        }
      })
      .catch(() => undefined);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d.down || !d.ready) return;
    const dx = e.screenX - d.x;
    const dy = e.screenY - d.y;
    if (!d.moved) {
      if (Math.hypot(dx, dy) <= 6) return;
      d.moved = true;
      void uiApi.setDragging(true);
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    }
    const scale = window.devicePixelRatio || 1;
    d.baseX = d.wx + dx * scale;
    d.baseY = d.wy + dy * scale;
    // 后端只在拖动开始后 3 秒内暂停穿透探测；长时间拖动时定期续期，
    // 避免中途被切回点击穿透而丢掉 pointerup。
    if (e.timeStamp - markAt.current > 900) {
      markAt.current = e.timeStamp;
      void uiApi.setDragging(true);
    }
    // 起手方向只判定一次：按下后第一次出现明确方向即锁定，之后无论怎么移动
    // （如上拖后左右移动）都保持该方向的姿态，直到松手。
    if (!d.dir && Math.max(Math.abs(dx), Math.abs(dy)) >= 12) {
      d.dir =
        Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down";
      window.dispatchEvent(new CustomEvent("lepi:drag", { detail: d.dir }));
    }
    // 人形态向上拖：让窗口多偏移一段，使举起的手掌正好落在抓取点上，
    // 看起来就是鼠标拎着她的手往上提；
    // 左右拖：把腰部（躯干轴）对齐到抓取点，鼠标始终"掐着腰"把人往左右拉。
    if (d.human && d.dir === "up") {
      d.targetX = (d.gx - d.handX) * scale;
      d.targetY = (d.gy - d.handY) * scale;
    } else if (d.human && (d.dir === "left" || d.dir === "right")) {
      const k = d.imgH / CANVAS_H;
      const dx = (WAIST_DX[d.dir] ?? 0) * k;
      d.targetX = (d.gx - (d.waistX + dx)) * scale;
      d.targetY = 0;
    } else {
      d.targetX = 0;
      d.targetY = 0;
    }
    if (!d.running) {
      d.running = true;
      d.raf = window.requestAnimationFrame(tick);
    }
  };

  const endDrag = () => {
    const d = drag.current;
    d.down = false;
    if (d.moved) {
      d.moved = false;
      d.dir = null;
      window.dispatchEvent(new CustomEvent("lepi:drag", { detail: null }));
      void uiApi.setDragging(false);
      // 松手后把附加偏移缓动回 0，窗口平滑落回跟手位置，不会突然跳一下
      d.targetX = 0;
      d.targetY = 0;
      if (!d.running && (d.offX !== 0 || d.offY !== 0)) {
        d.running = true;
        d.raf = window.requestAnimationFrame(tick);
      }
    }
  };

  const onPointerUp = () => {
    const d = drag.current;
    const wasMoved = d.moved;
    endDrag();
    if (wasMoved) return;

    const now = Date.now();
    if (now - lastClickAt.current < 280) {
      lastClickAt.current = 0;
      if (clickTimer.current) {
        window.clearTimeout(clickTimer.current);
        clickTimer.current = null;
      }
      const nowPhase = useAppStore.getState().snapshot?.phase ?? "focus";
      if (nowPhase === "focus") {
        void randomTalk();
      } else {
        // 休息期双击 = 逗它跑一圈；专注期仍然只是随机搭话
        window.dispatchEvent(new Event("lepi:poke-run"));
      }
      return;
    }
    lastClickAt.current = now;
    clickTimer.current = window.setTimeout(() => {
      clickTimer.current = null;
      void pat();
    }, 280);
  };

  // 快捷启动菜单：打开期间临时禁用点击穿透，保证菜单与遮罩可点
  const shortcuts = settings?.shortcuts ?? [];
  const closeLaunch = useCallback(() => {
    setLaunchOpen(false);
    setLaunchError("");
    void uiApi.setInteractive(false);
  }, []);

  useEffect(() => {
    if (!launchOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeLaunch();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [launchOpen, closeLaunch]);

  // 右键菜单：打开期间临时禁用点击穿透，保证菜单与遮罩可点
  const closeCtxMenu = useCallback(() => {
    setCtxMenu(null);
    void uiApi.setInteractive(false);
  }, []);

  useEffect(() => {
    if (!ctxMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeCtxMenu();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctxMenu, closeCtxMenu]);

  useEffect(
    () => () => {
      void uiApi.setInteractive(false);
      const d = drag.current;
      if (d.raf) window.cancelAnimationFrame(d.raf);
    },
    [],
  );

  const launch = (path: string) => {
    uiApi.launchApp(path).then(
      () => closeLaunch(),
      (e) => setLaunchError(String(e)),
    );
  };

  const phase = snapshot?.phase ?? "focus";
  const status = snapshot?.status ?? "idle";
  const remaining =
    snapshot?.remainingSec ?? (settings?.durations.focusMin ?? 25) * 60;
  const cycleSize = Math.min(settings?.longBreakEvery ?? 4, 6);
  const cycleDone = snapshot?.focusInCycle ?? 0;
  const scale = settings?.pet.scale ?? 1;
  const opacity = settings?.pet.opacity ?? 0.96;
  const skin = settings?.pet.skin === "mochi" ? "mochi" : "lepi";

  return (
    <div
      className="pet-window"
      data-phase={phase}
      data-status={status}
      data-skin={skin}
      style={{ ["--pet-scale" as string]: scale, ["--pet-opacity" as string]: opacity }}
    >
      <div className="pet-halo" />
      <div className={`speech-bubble ${bubble ? "is-visible" : ""}`}>
        {bubble?.text ?? ""}
      </div>

      {launchOpen ? (
        <>
          <div className="launch-scrim" onClick={closeLaunch} />
          <div className="launch-menu">
            <span className="launch-title">快捷启动</span>
            {shortcuts.map((sc, i) => (
              <button
                key={`${sc.path}-${i}`}
                title={sc.path}
                onClick={() => launch(sc.path)}
              >
                {sc.name || sc.path.split(/[\\/]/).pop() || sc.path}
              </button>
            ))}
            {launchError ? <div className="launch-error">{launchError}</div> : null}
            <button
              className="launch-settings"
              onClick={() => {
                closeLaunch();
                void uiApi.showPanel("settings");
              }}
            >
              打开设置…
            </button>
          </div>
        </>
      ) : null}

      {ctxMenu ? (
        <>
          <div className="ctx-scrim" onClick={closeCtxMenu} />
          <div className="ctx-menu" style={{ left: ctxMenu.x, top: ctxMenu.y }}>
            {skin === "lepi" ? (
              <button
                className="ctx-transform"
                onClick={() => {
                  closeCtxMenu();
                  window.dispatchEvent(new Event("lepi:toggle-transform"));
                }}
              >
                变身
              </button>
            ) : null}
            {skin === "lepi" ? (
              <button
                className="ctx-preview"
                onClick={() => {
                  closeCtxMenu();
                  setPreviewOpen(true);
                  void uiApi.setInteractive(true);
                }}
              >
                动作预览…
              </button>
            ) : null}
            <button
              className="ctx-translate"
              onClick={() => {
                const cur = useAppStore.getState().settings?.translate;
                if (!cur) return;
                const next = !cur.enabled;
                const t = { ...cur, enabled: next };
                void settingsApi
                  .saveTranslate(t)
                  .catch((e) => showBubble(`保存失败：${String(e)}`, "translate_error"));
                useAppStore.setState((s) =>
                  s.settings ? { settings: { ...s.settings, translate: { ...s.settings.translate, enabled: next } } } : {},
                );
                if (next) {
                  showBubble(
                    t.apiKey.trim()
                      ? "划词翻译已开启，用鼠标选中一段英文试试"
                      : "已开启，但还没填 API Key，去设置里填一下",
                    "idle",
                  );
                } else {
                  showBubble("划词翻译已关闭", "idle");
                }
                closeCtxMenu();
              }}
            >
              划词翻译：{useAppStore.getState().settings?.translate?.enabled ? "开" : "关"}
            </button>
            {shortcuts.length > 0 ? (
              <button
                className="ctx-launch"
                onClick={() => {
                  closeCtxMenu();
                  setLaunchOpen(true);
                  setLaunchError("");
                  void uiApi.setInteractive(true);
                }}
              >
                快捷启动…
              </button>
            ) : null}
            <button
              className="ctx-settings"
              onClick={() => {
                closeCtxMenu();
                void uiApi.showPanel("settings");
              }}
            >
              打开设置…
            </button>
          </div>
        </>
      ) : null}

      {/* 调试用动作预览（上线前删除）：从右键菜单打开，点 × 才关闭 */}
      {skin === "lepi" && previewOpen ? (
        <div className="debug-panel">
          <div className="debug-head">
            <span>动作预览（调试）</span>
            <button
              className="debug-close"
              title="关闭"
              onClick={() => {
                setPreviewOpen(false);
                void uiApi.setInteractive(false);
              }}
            >
              ×
            </button>
          </div>
          <div className="debug-grid">
            {PREVIEW_ACTIONS.map((a) => (
              <button
                key={a.key}
                onClick={() =>
                  window.dispatchEvent(new CustomEvent("lepi:preview", { detail: a.key }))
                }
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div
        className="pet-stage"
        data-skin={skin}
        data-pose={pose ?? "none"}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={endDrag}
        onContextMenu={(e) => {
          e.preventDefault();
          setCtxMenu({ x: e.clientX, y: e.clientY });
          void uiApi.setInteractive(true);
        }}
      >
        {skin === "mochi" ? <MochiPet /> : <LepiPet pose={pose} phase={phase} speaking={speaking} />}
      </div>

      <button className="timer-plate" onClick={() => void uiApi.showPanel("timer")} title="打开控制面板">
        <span className={`phase-dot phase-${phase}`} />
        <span className="plate-phase">{phaseLabel[phase]}</span>
        <span className={`plate-time ${status === "paused" ? "is-paused" : ""}`}>
          {formatSeconds(remaining)}
        </span>
        <span className="cycle-dots">
          {Array.from({ length: cycleSize }).map((_, i) => (
            <i key={i} className={i < cycleDone ? "filled" : ""} />
          ))}
        </span>
      </button>
    </div>
  );
}
