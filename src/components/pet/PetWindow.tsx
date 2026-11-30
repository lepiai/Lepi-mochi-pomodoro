import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { PhysicalPosition } from "@tauri-apps/api/dpi";
import { getCurrentWindow, monitorFromPoint } from "@tauri-apps/api/window";
import { EVT } from "../../lib/events";
import { formatSeconds, phaseLabel } from "../../lib/format";
import { settingsApi, timerApi, uiApi, type TimerSnapshot } from "../../lib/tauri";
import { useAppStore } from "../../stores/app";
import { LepiPet } from "./LepiPet";
import { MochiPet } from "./MochiPet";
import "../../styles/pet.css";

type Pose = "celebrate" | null;

interface SayPayload {
  text: string;
  kind: string;
}

/** 圆环扇区路径：从正上方起顺时针，a0/a1 为弧度。 */
function ringSector(cx: number, cy: number, ro: number, ri: number, a0: number, a1: number) {
  const pt = (r: number, a: number) => `${cx + r * Math.sin(a)} ${cy - r * Math.cos(a)}` as const;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${pt(ro, a0)}A${ro} ${ro} 0 ${large} 1 ${pt(ro, a1)}L${pt(ri, a1)}A${ri} ${ri} 0 ${large} 0 ${pt(ri, a0)}Z`;
}

const CTX_ICONS: Record<string, ReactNode> = {
  transform: (
    <>
      <path d="M16 7a6 6 0 0 0-10-2L4 7M4 3v4h4" />
      <path d="M4 13a6 6 0 0 0 10 2l2-2M16 17v-4h-4" />
    </>
  ),
  translate: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M3 10h14M10 3c2 2 2 12 0 14M10 3c-2 2-2 12 0 14" />
    </>
  ),
  launch: <path d="M11 2 5 11h4l-1 7 7-10h-4l1-6z" />,
  settings: (
    <>
      <circle cx="10" cy="10" r="3" />
      <path d="M10 2v3M10 15v3M2 10h3M15 10h3M4.5 4.5l2 2M13.5 13.5l2 2M15.5 4.5l-2 2M6.5 13.5l-2 2" />
    </>
  ),
};

interface CtxItem {
  key: string;
  label: string;
  title: string;
  onClick: () => void;
  dot?: boolean;
}

export function PetWindow() {
  const settings = useAppStore((s) => s.settings);
  const snapshot = useAppStore((s) => s.snapshot);
  const [bubble, setBubble] = useState<{ text: string; kind: string } | null>(null);
  // 语音播报中：人形态切到对应姿态的说话循环，播完自动回到站姿/坐姿
  const [speaking, setSpeaking] = useState(false);
  // 语音对话录音中：显示中部常驻"在听"状态（声波动画 + 光环），松手后清除
  const [listening, setListening] = useState(false);
  const [pose, setPose] = useState<Pose>(null);
  // 右键菜单：环形轮盘固定在宠物中心；launch 子页展示快捷启动项
  const [ctxOpen, setCtxOpen] = useState(false);
  const [ctxPage, setCtxPage] = useState<"main" | "launch">("main");
  const bubbleTimer = useRef<number | null>(null);
  const bubbleKind = useRef<string | null>(null);
  const poseTimer = useRef<number | null>(null);
  const idleGreeted = useRef(false);

  const showBubble = useCallback((text: string, kind = "idle") => {
    bubbleKind.current = kind;
    setBubble({ text, kind });
    if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current);
    // 划词翻译等待：一直挂着，等翻译结果回来再清掉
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
        listen<{ phase: string; text: string }>(EVT.voiceChatStatus, (e) => {
          const { phase, text } = e.payload;
          // recording：中部已有"在听"声波动画，不再弹气泡（避免重复 + 遮住宠物）
          // 同时清掉上一轮对话可能残留的回复气泡，只留中部标识
          if (phase === "recording") {
            setListening(true);
            if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current);
            bubbleTimer.current = null;
            bubbleKind.current = null;
            setBubble(null);
            return;
          }
          // 录音结束：立刻收起"在听"视觉，再给阶段反馈
          if (phase === "recognizing" || phase === "stt" || phase === "think") {
            setListening(false);
            showBubble(
              phase === "recognizing" ? "识别中…" : phase === "stt" ? "正在听写…" : `你说：${text}`,
              "voice_chat",
            );
            return;
          }
          if (phase === "error" || phase === "disabled") {
            setListening(false);
            showBubble(text, "voice_chat_error");
            return;
          }
          // done/speak：清掉常驻气泡，回复正文走 pet://say 事件展示
          if (phase === "done") {
            setListening(false);
          }
        }),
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
    // 拖拽期间缓存的显示器工作区（物理像素）与窗口尺寸，用于把窗口限制在屏幕内
    bounds: null as null | {
      left: number;
      top: number;
      right: number;
      bottom: number;
      winW: number;
      winH: number;
    },
  });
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
    let px = d.baseX + d.offX;
    let py = d.baseY + d.offY;
    // 把窗口限制在鼠标所在显示器工作区内，至少保留 40% 宽高可见：
    // 即便上拖附加了偏移，也保证宠物永远有一部分能被鼠标抓回来。
    const b = d.bounds;
    if (b) {
      const keepX = b.winW * 0.4;
      const keepY = b.winH * 0.4;
      const minX = b.left - b.winW + keepX;
      const maxX = b.right - keepX;
      const minY = b.top - b.winH + keepY;
      const maxY = b.bottom - keepY;
      if (minX <= maxX) px = Math.min(maxX, Math.max(minX, px));
      if (minY <= maxY) py = Math.min(maxY, Math.max(minY, py));
    }
    void getCurrentWindow()
      .setPosition(new PhysicalPosition(Math.round(px), Math.round(py)))
      .catch(() => undefined);
    if (!d.down && d.offX === 0 && d.offY === 0) {
      d.running = false;
      d.raf = 0;
      return;
    }
    d.raf = window.requestAnimationFrame(tick);
  };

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
    // 举手姿态的图片按舞台高 100% 显示、宽高比 544:800、底边贴舞台底（与其他帧同尺寸）；
    // 据此先把"手掌"在窗口内的位置算出来，向上拖时用它对齐鼠标。
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const h = rect.height;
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
      bounds: null,
    };
    // 用鼠标所在点取显示器工作区（窗口此时可能已在屏幕外，不能依赖 currentMonitor），
    // 配合窗口物理尺寸一起缓存，供 tick() 每帧 clamp 窗口位置。
    // screenX/Y 是 CSS 逻辑像素，monitorFromPoint 要物理像素，故乘 dpr。
    const dpr = window.devicePixelRatio || 1;
    void Promise.all([
      getCurrentWindow().outerPosition(),
      getCurrentWindow().outerSize(),
      monitorFromPoint(e.screenX * dpr, e.screenY * dpr),
    ])
      .then(([p, sz, monitor]) => {
        if (drag.current.x !== e.screenX || drag.current.y !== e.screenY) return;
        drag.current.wx = p.x;
        drag.current.wy = p.y;
        drag.current.ready = true;
        if (monitor) {
          const wa = monitor.workArea;
          drag.current.bounds = {
            left: wa.position.x,
            top: wa.position.y,
            right: wa.position.x + wa.size.width,
            bottom: wa.position.y + wa.size.height,
            winW: sz.width,
            winH: sz.height,
          };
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

  // 单击/双击原本会切姿态并弹气泡，视觉上"闪两下"；已按需求移除点击交互，
  // 这里只负责结束拖拽（拖拽、右键菜单、计时圆盘均不受影响）。
  const onPointerUp = () => {
    endDrag();
  };

  // 快捷启动项：环形子页直接展示，点扇区即启动
  const shortcuts = settings?.shortcuts ?? [];

  // 右键菜单：打开期间临时禁用点击穿透，保证菜单与遮罩可点
  const closeCtxMenu = useCallback(() => {
    setCtxOpen(false);
    setCtxPage("main");
    void uiApi.setInteractive(false);
  }, []);

  useEffect(() => {
    if (!ctxOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (ctxPage === "launch") setCtxPage("main");
      else closeCtxMenu();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctxOpen, ctxPage, closeCtxMenu]);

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
      () => closeCtxMenu(),
      (e) => showBubble(`启动失败：${String(e)}`, "launch_error"),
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
  const translateEnabled = Boolean(settings?.translate?.enabled);

  // 圆环菜单项：按实际可用项均分扇区（mochi 皮肤无变身、无快捷启动时无启动项）
  const ctxItems: CtxItem[] = [];
  if (skin === "lepi") {
    ctxItems.push({
      key: "transform",
      label: "变身",
      title: "变身",
      onClick: () => {
        closeCtxMenu();
        window.dispatchEvent(new Event("lepi:toggle-transform"));
      },
    });
  }
  ctxItems.push({
    key: "translate",
    label: "翻译",
    title: translateEnabled ? "划词翻译：开" : "划词翻译：关",
    dot: translateEnabled,
    onClick: () => {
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
    },
  });
  if (shortcuts.length > 0) {
    ctxItems.push({
      key: "launch",
      label: "启动",
      title: "快捷启动 →",
      onClick: () => setCtxPage("launch"),
    });
  }
  ctxItems.push({
    key: "settings",
    label: "设置",
    title: "打开设置",
    onClick: () => {
      closeCtxMenu();
      void uiApi.showPanel("settings");
    },
  });

  // 圆环扇区几何：中心 110,110，外半径 104、内半径 62，每项均分一圈
  const CTX_CX = 110;
  const CTX_CY = 110;
  const CTX_RO = 104;
  const CTX_RI = 62;
  const CTX_STEP = (Math.PI * 2) / ctxItems.length;
  const CTX_GAP = 0.028;

  return (
    <div
      className="pet-window"
      data-phase={phase}
      data-status={status}
      data-skin={skin}
      data-listening={listening}
      style={{ ["--pet-scale" as string]: scale, ["--pet-opacity" as string]: opacity }}
    >
      <div className="pet-halo" />
      <div className={`speech-bubble ${bubble ? "is-visible" : ""}`}>
        {bubble?.text ?? ""}
      </div>

      {/* 语音对话录音中：常驻"在听"指示——声波条 + 呼吸光环，让录音状态一眼可见 */}
      <div className={`voice-listen ${listening ? "is-on" : ""}`} aria-hidden={!listening}>
        <div className="voice-listen-ring" />
        <div className="voice-listen-bars">
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
        <span className="voice-listen-label">在听</span>
      </div>

      {ctxOpen ? (
        <>
          <div className="ctx-scrim" onClick={closeCtxMenu} />
          <div
            className={`ctx-radial ${ctxPage === "launch" ? "is-subpage" : ""}`}
            data-skin={skin}
            role="menu"
            aria-label="桌宠快捷菜单"
          >
            <svg className="ctx-ring" viewBox="-12 -12 244 244" width="220" height="220">
              {/* 外圈装饰齿轮（纯装饰，位于正上方） */}
              <g className="ctx-ring-deco" transform={`translate(${CTX_CX} ${CTX_CY - CTX_RO - 6})`}>
                <circle r="5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <circle r="1.8" fill="currentColor" />
                {Array.from({ length: 8 }).map((_, i) => {
                  const a = (i * Math.PI) / 4;
                  return (
                    <line
                      key={i}
                      x1={Math.cos(a) * 6.4}
                      y1={Math.sin(a) * 6.4}
                      x2={Math.cos(a) * 8.2}
                      y2={Math.sin(a) * 8.2}
                      stroke="currentColor"
                      strokeWidth="1.4"
                    />
                  );
                })}
              </g>

              {ctxPage === "main" ? (
                /* 主菜单：每项一格，中心镂空透出宠物 */
                ctxItems.map((item, i) => {
                  const a0 = -Math.PI / 2 + i * CTX_STEP + CTX_GAP;
                  const a1 = -Math.PI / 2 + (i + 1) * CTX_STEP - CTX_GAP;
                  const am = (a0 + a1) / 2;
                  // 与 ringSector 同一角度约定：0 弧度在正上方、顺时针，x=sin、y=-cos
                  const iconR = (CTX_RO + CTX_RI) / 2;
                  const ix = CTX_CX + iconR * Math.sin(am);
                  const iy = CTX_CY - iconR * Math.cos(am);
                  return (
                    <g
                      key={item.key}
                      className={`ctx-sector ${item.dot ? "is-on" : ""}`}
                      role="menuitem"
                      aria-label={item.title}
                      onClick={item.onClick}
                    >
                      <title>{item.title}</title>
                      <path className="ctx-sector-bg" d={ringSector(CTX_CX, CTX_CY, CTX_RO, CTX_RI, a0, a1)} />
                      <g
                        className="ctx-sector-icon"
                        transform={`translate(${ix - 11} ${iy - 11}) scale(1.1)`}
                        fill="none"
                        stroke="#fffaf2"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        {CTX_ICONS[item.key]}
                      </g>
                      {item.dot !== undefined ? (
                        <circle className="ctx-sector-dot" cx={ix + 11} cy={iy - 11} r="3.4" />
                      ) : null}
                    </g>
                  );
                })
              ) : (
                /* 快捷启动子页：每个 app 一格，点扇区直接启动 */
                shortcuts.map((sc, i) => {
                  const step = (Math.PI * 2) / shortcuts.length;
                  const a0 = -Math.PI / 2 + i * step + CTX_GAP;
                  const a1 = -Math.PI / 2 + (i + 1) * step - CTX_GAP;
                  const am = (a0 + a1) / 2;
                  const iconR = (CTX_RO + CTX_RI) / 2;
                  const ix = CTX_CX + iconR * Math.sin(am);
                  const iy = CTX_CY - iconR * Math.cos(am);
                  const name = (sc.name || sc.path.split(/[\\/]/).pop() || sc.path).trim();
                  const label = name.slice(0, 2) || "?";
                  return (
                    <g
                      key={`${sc.path}-${i}`}
                      className="ctx-sector ctx-app"
                      role="menuitem"
                      aria-label={name}
                      onClick={() => launch(sc.path)}
                    >
                      <title>{`${name} — ${sc.path}`}</title>
                      <path className="ctx-sector-bg" d={ringSector(CTX_CX, CTX_CY, CTX_RO, CTX_RI, a0, a1)} />
                      <circle className="ctx-app-bg" cx={ix} cy={iy} r="18" />
                      <text className="ctx-app-label" x={ix} y={iy + 0.5} textAnchor="middle" dominantBaseline="central">
                        {label}
                      </text>
                    </g>
                  );
                })
              )}

              {/* 子页中心返回键；主页保持镂空透出宠物 */}
              {ctxPage === "launch" ? (
                <g
                  className="ctx-back"
                  role="menuitem"
                  aria-label="返回主菜单"
                  onClick={() => setCtxPage("main")}
                >
                  <title>返回主菜单</title>
                  {/* 返回键放在环正下方外侧，与顶部齿轮对称，完全不挡宠物 */}
                  <rect
                    className="ctx-back-bg"
                    x={CTX_CX - 27}
                    y={CTX_CY + CTX_RO + 4}
                    width="54"
                    height="20"
                    rx="10"
                  />
                  <g transform={`translate(${CTX_CX} ${CTX_CY + CTX_RO + 14})`}>
                    <path
                      className="ctx-back-arrow"
                      d="M-16 0H-8M-8 0 -12-4M-8 0 -12 4"
                      fill="none"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <text className="ctx-back-label" x="3" y="0" textAnchor="middle" dominantBaseline="central">
                      返回
                    </text>
                  </g>
                </g>
              ) : null}

              {/* 内圈细环，收住镂空边缘 */}
              <circle className="ctx-ring-inner" cx={CTX_CX} cy={CTX_CY} r={CTX_RI} fill="none" />
            </svg>
          </div>
        </>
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
          setCtxPage("main");
          setCtxOpen(true);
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
