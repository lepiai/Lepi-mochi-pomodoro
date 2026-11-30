import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import idleUrl from "../../assets/lepi/lepi-idle.png";
import yawnUrl from "../../assets/lepi/lepi-yawn.png";
import sleepUrl from "../../assets/lepi/lepi-sleep.png";
import cheerUrl from "../../assets/lepi/lepi-cheer.png";
import standUrl from "../../assets/lepi/lepi-stand.png";

/**
 * 位图桌宠形象。静态姿态为同一角色、同一脚底基线的透明背景图，
 * 由 ComfyUI 上的 Qwen Image 2.1 以同一张参考图编辑生成。
 * 动态部分（坐姿点头摇尾、左右张望、小跑、趴睡呼吸）来自 MiniMax H3 视频抽帧，
 * 已逐帧绿幕抠像并按 idle 的帽心/脚底基线锚定，画布宽度随尾巴摆幅自适应。
 */
const FRAMES = {
  idle: idleUrl,
  stand: standUrl,
  yawn: yawnUrl,
  sleep: sleepUrl,
  cheer: cheerUrl,
} as const;

type Frame = keyof typeof FRAMES;

/** 批量导入序列帧并按文件名中的帧号数字排序：支持两位/三位数帧名。 */
function sequence(modules: Record<string, string>) {
  return Object.entries(modules)
    .sort(([a], [b]) => {
      const na = a.match(/(\d+)\.(?:png|webp)$/)?.[1];
      const nb = b.match(/(\d+)\.(?:png|webp)$/)?.[1];
      if (na && nb) return Number(na) - Number(nb);
      return a < b ? -1 : a > b ? 1 : 0;
    })
    .map(([, v]) => v);
}

/** 坐姿：25 帧一个点头+摆尾周期（视频 h3_i2v_00004），16fps 慢放约 1.56s。 */
const SIT = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-sit-[0-9][0-9].png", {
    eager: true,
    import: "default",
  }),
);
const SIT_INTERVAL = 62;
/** 同一段坐姿序列加速播放，作为专注期的"摇尾巴"小动作，不跳相位。 */
const SIT_FAST_INTERVAL = 42;

/** 左右张望：两段视频各 37 帧（h3_i2v_00008 / 00009），约 3s 一次，身体不位移。 */
const LOOK = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-look-[0-9][0-9].png", {
    eager: true,
    import: "default",
  }),
);
const LOOK2 = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-look2-[0-9][0-9].png", {
    eager: true,
    import: "default",
  }),
);
const LOOK_INTERVAL = 83;

/** 小跑：22 帧（h3_i2v_00001），24fps 一个完整步态周期，保留视频自带的上下起伏。 */
const RUN = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-run-[0-9][0-9].png", {
    eager: true,
    import: "default",
  }),
);
const RUN_INTERVAL = 42;

/**
 * 慵懒趴睡：三段式（重生成版，同一段视频分段锚定，脚底逐帧贴基线）。
 * DOWN 77 帧：坐着缓缓趴下，前腿前伸、脑袋歪靠前爪；播完接 LOOP。
 * LOOP 52 帧：趴姿慵懒打盹（呼吸起伏、耳朵耷拉、尾巴扫地），ping-pong 往返播放无接缝，
 * 一轮往返约 10.4s，折合每分钟约 20 次呼吸，接近小型犬静息呼吸。
 * UP 29 帧：视频自带的"撑起前腿坐回"段，专注期开始时播放，趴→坐不硬切。
 */
const SLEEP_DOWN = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-sleepdown-[0-9]*.png", {
    eager: true,
    import: "default",
  }),
);
const SLEEP_LOOP = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-sleeploop-[0-9]*.png", {
    eager: true,
    import: "default",
  }),
);
const SLEEP_UP = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-sleepup-[0-9]*.png", {
    eager: true,
    import: "default",
  }),
);
const SLEEP_DOWN_INTERVAL = 55;
const SLEEP_LOOP_INTERVAL = 100;
const SLEEP_UP_INTERVAL = 42;

/**
 * 期待投喂：61 帧（重生成版，约 2.5s）。小狗坐着、吐舌、仰头期待，
 * 与番茄结束的庆祝时长一致，播完即可接回当前阶段。
 */
const CHEER = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-cheer-[0-9][0-9].png", {
    eager: true,
    import: "default",
  }),
);
const CHEER_INTERVAL = 42;

/**
 * 站立期待：107 帧（重生成版，约 4.5s）。从坐姿缓慢起身 → 站立摇尾巴、
 * 歪头、吐舌头喘气 → 缓缓坐回原位。首尾都是坐姿，与 idle 无缝衔接，
 * 不再需要硬切过渡。按源视频 24fps 全帧播放。
 */
const STAND = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-stand-[0-9]*.png", {
    eager: true,
    import: "default",
  }),
);
const STAND_INTERVAL = 42;

/**
 * 打哈欠：85 帧左右（约 3s 源视频）。坐着打一个大哈欠再坐回原姿，
 * 首末帧与 idle 衔接，按源视频 24fps 全帧播放，锚定方式与站立一致。
 */
const YAWN = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-yawn-[0-9]*.png", {
    eager: true,
    import: "default",
  }),
);
const YAWN_INTERVAL = 42;

/**
 * 变身形态：狐耳少女立绘由 H3 视频抽帧生成（107 帧，约 4.5s），
 * 已按狗形态脚底基线锚定（canvas 420×620），形象 100% 保留原图。
 * 右键菜单「变身」触发：播闪光/光环/粒子特效遮罩 → 狗↔人切换，人形态循环播放。
 */
const HUMAN = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-human-[0-9]*.png", {
    eager: true,
    import: "default",
  }),
);
const HUMAN_INTERVAL = 42;

/**
 * 变身形态·休息：盘腿坐下抱膝打盹（H3 视频抽帧，约 N 帧），
 * 与站立 HUMAN 同比例、脚底同基线锚定，休息期（phase !== focus）变身时显示。
 */
const HUMAN_REST = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-human-rest-[0-9]*.png", {
    eager: true,
    import: "default",
  }),
);

/**
 * 变身形态·休息过渡：站立托腮 → 蹲下捧番茄研究（FL2VA 首尾帧，124 帧约 5.2s）。
 * 首帧与 HUMAN_THINK_STAND 同锚定（帽心 210.5 / 基线 605 / 画布 440×620），
 * 尾帧是等尺度蹲姿，因此倒放即为"蹲→站"，用于回到专注期时无缝起身。
 */
const HUMAN_CROUCH = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-human-crouch-[0-9]*.png", {
    eager: true,
    import: "default",
  }),
);
// 过渡片第 75 帧左右已蹲姿到位，尾段只是同姿态微抖；裁到这里直接接循环，
// 避免蹲下后长时间静止。过渡用更快的帧间隔，循环段保持原速。
const CROUCH_SETTLE_FRAME = 88;
const CROUCH_TRANSITION_INTERVAL = 30;
const CROUCH_INTERVAL = 42;

/**
 * 变身形态·蹲姿循环：蹲着捧番茄摇尾巴（呼吸、摆尾，124 帧约 5.2s）。
 * 素材首尾同图（尾帧≈首帧），正向顺序循环即可无缝衔接，无需 ping-pong 往返倒放。
 * 首帧与 HUMAN_CROUCH 末帧同源同锚定，过渡播完后接管显示，避免蹲下后静止。
 */
const HUMAN_CROUCH_LOOP = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-human-crouch-loop-[0-9]*.png", {
    eager: true,
    import: "default",
  }),
);

/**
 * 变身形态·思考：盘腿托腮望向斜上方（H3 视频抽帧），专注期人形态常驻，
 * 与 HUMAN_REST 同锚定（帽宽 184 / 基线 605 / 画布 440×620）。
 */
const HUMAN_THINK = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-human-think-[0-9]*.png", {
    eager: true,
    import: "default",
  }),
);

/** 变身形态·开心：番茄结束时原地小幅跳跃大笑，与站立资产同身高同基线。 */
const HUMAN_HAPPY = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-human-happy-[0-9]*.png", {
    eager: true,
    import: "default",
  }),
);

/** 变身形态·站立思考：专注期常驻（站着托腮、歪头、狐尾轻摆），与站立资产同身高同基线。 */
const HUMAN_THINK_STAND = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-human-think-stand-[0-9]*.png", {
    eager: true,
    import: "default",
  }),
);

/** 待机小动作：从托腮姿势把双手背到身后，再凑近看镜头，首尾都回到托腮 P0。 */
const IDLE_LEAN = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-idle-lean-[0-9]*.webp", {
    eager: true,
    import: "default",
  }),
);

/**
 * 待机随机动作池：扶帽檐 / 单手叉腰 / 伸懒腰 / 打哈欠。
 * 每段都由 H3 首尾同帧闭环生成，首末帧都是托腮 P0，插在托腮循环后硬切无跳变。
 */
const IDLE_ACTIONS = [
  sequence(
    import.meta.glob<string>("../../assets/lepi/lepi-idle-hat-[0-9]*.webp", {
      eager: true,
      import: "default",
    }),
  ),
  sequence(
    import.meta.glob<string>("../../assets/lepi/lepi-idle-hip-[0-9]*.webp", {
      eager: true,
      import: "default",
    }),
  ),
  sequence(
    import.meta.glob<string>("../../assets/lepi/lepi-idle-stretch-[0-9]*.webp", {
      eager: true,
      import: "default",
    }),
  ),
  sequence(
    import.meta.glob<string>("../../assets/lepi/lepi-idle-yawn-[0-9]*.webp", {
      eager: true,
      import: "default",
    }),
  ),
].filter((s) => s.length > 0);

/** 待机变体：0 固定是「背手凑近」，其余是随机动作。 */
const IDLE_VARIANTS: string[][] = [IDLE_LEAN, ...IDLE_ACTIONS].filter((s) => s.length > 0);

/**
 * 变身形态·说话（站立）：四段首尾都回到同一站姿 P0 的闭环动作。
 * 播报期间按顺序轮播（抬手比划 → 摊手示意 → 手指旁边 → 前倾凑近），
 * 段与段在 P0 交接；退出时顺势把当前段收尾播完再回站姿。
 * closeAt 是当前段"开始收手"的帧比例，用于决定播报结束时是否还来得及收尾。
 */
const TALK_MODULES: { seq: string[]; closeAt: number }[] = [
  {
    seq: sequence(
      import.meta.glob<string>("../../assets/lepi/lepi-talk-a-[0-9]*.webp", {
        eager: true,
        import: "default",
      }),
    ),
    closeAt: 0.55,
  },
  {
    seq: sequence(
      import.meta.glob<string>("../../assets/lepi/lepi-talk-b-[0-9]*.webp", {
        eager: true,
        import: "default",
      }),
    ),
    closeAt: 0.55,
  },
  {
    seq: sequence(
      import.meta.glob<string>("../../assets/lepi/lepi-talk-c-[0-9]*.webp", {
        eager: true,
        import: "default",
      }),
    ),
    closeAt: 0.55,
  },
  {
    seq: sequence(
      import.meta.glob<string>("../../assets/lepi/lepi-talk-d-[0-9]*.webp", {
        eager: true,
        import: "default",
      }),
    ),
    // 前倾段由「去程 3s + 回程 2.5s」合成，去程约占一半
    closeAt: 0.5,
  },
].filter((m) => m.seq.length > 0);
const TALK_MODULE_COUNT = TALK_MODULES.length;

/** 变身形态·说话（坐姿）：休息期说话用，盘腿抱膝、抬头说话，与 HUMAN_REST 同画布同基线。 */
const HUMAN_TALK_SIT = sequence(
  import.meta.glob<string>("../../assets/lepi/lepi-human-talk-sit-[0-9]*.png", {
    eager: true,
    import: "default",
  }),
);

/**
 * 变身形态·拖拽反应（H3 I2VA 生成后被拽姿态，24fps 正向循环）：
 * 左右为腰部被拖、双脚拖地，上为拎起悬空；向下不做姿态变化，保持站姿。
 * 三套均按站立资产同比例锚定（帽心 210.5 / 基线 605），画布按姿态向两侧扩展。
 */
const HUMAN_DRAG = {
  left: sequence(
    import.meta.glob<string>("../../assets/lepi/lepi-human-drag-left-[0-9]*.png", {
      eager: true,
      import: "default",
    }),
  ),
  right: sequence(
    import.meta.glob<string>("../../assets/lepi/lepi-human-drag-right-[0-9]*.png", {
      eager: true,
      import: "default",
    }),
  ),
  up: sequence(
    import.meta.glob<string>("../../assets/lepi/lepi-human-drag-up-[0-9]*.png", {
      eager: true,
      import: "default",
    }),
  ),
} as const;

interface Props {
  pose: "celebrate" | null;
  phase: string;
  /** 语音播报中：切到对应的说话循环，播完自动回到当前站姿/坐姿 */
  speaking?: boolean;
}

const IDLE_GAP_MIN = 6000;
const IDLE_GAP_MAX = 13000;

export function LepiPet({ pose, phase, speaking = false }: Props) {
  const [frame, setFrame] = useState<Frame>("idle");
  const [sitIndex, setSitIndex] = useState(-1);
  const [sitFast, setSitFast] = useState(false);
  const [lookIndex, setLookIndex] = useState(-1);
  const [lookSeq, setLookSeq] = useState(0);
  const [runIndex, setRunIndex] = useState(-1);
  // 拖拽方向反应：仅人形态使用专用拖拽动画帧
  const [dragDir, setDragDir] = useState<"up" | "left" | "right" | null>(null);
  // 当前说话动作模块（四段闭环轮播）
  const [talkMod, setTalkMod] = useState(0);
  // 当前待机变体：托腮之后插入哪一段动作（0 为背手凑近）
  const [idleVariant, setIdleVariant] = useState(0);
  const idleRecent = useRef<number[]>([]);
  const prevHumanIndex = useRef(-1);
  const prevTalkIndex = useRef(0);
  const [sleepIndex, setSleepIndex] = useState(-1);
  const [sleepDownIndex, setSleepDownIndex] = useState(-1);
  const [sleepUpIndex, setSleepUpIndex] = useState(-1);
  const [cheerIndex, setCheerIndex] = useState(-1);
  const [standIndex, setStandIndex] = useState(-1);
  const [yawnIndex, setYawnIndex] = useState(-1);
  // 变身形态：humanIndex >= 0 表示当前是人形态（值为人序列帧号），-1 表示狗形态
  const [humanIndex, setHumanIndex] = useState(-1);
  // 休息过渡：crouchIndex 为过渡段帧号；crouchLoopIndex 为蹲姿循环帧号（>=0 时接管显示）。
  // phase 用 ref，避免帧推进 state 变化反复重启动画。
  const [crouchIndex, setCrouchIndex] = useState(-1);
  const [crouchLoopIndex, setCrouchLoopIndex] = useState(-1);
  const crouchPhase = useRef<"idle" | "down" | "hold" | "up">("idle");
  // 说话收尾：播报结束后从闭合循环的收尾段起播，手收回再切回站姿
  const [talkClosing, setTalkClosing] = useState(false);
  // 变身特效播放中：闪光/光环/粒子遮罩，掩盖狗↔人画风切换
  const [transformFx, setTransformFx] = useState(false);
  // 调试用动作预览：打开后挂起正常调度，逐个播放指定动作（后续会连同按钮一起删除）
  const [previewing, setPreviewing] = useState(false);
  const [previewAction, setPreviewAction] = useState<string | null>(null);
  const [previewTick, setPreviewTick] = useState(0);
  const sitPos = useRef(0);
  const greeted = useRef(false);
  // 休息期趴睡中：专注期开始时据此播"趴→坐回"过渡，避免硬切
  const wasSleeping = useRef(false);
  // 上一帧是否在播报：播报结束的那一帧据此切到收尾段
  const wasSpeaking = useRef(false);
  const resting = phase !== "focus";

  // 拖拽方向：PetWindow 轮询窗口位置后派发，detail 为方向，松手为 null
  useEffect(() => {
    const onDrag = (e: Event) => {
      const dir = (e as CustomEvent<string | null>).detail;
      // 向下拖只移动窗口，人物保持站姿（不做下蹲）
      setDragDir(dir === "up" || dir === "left" || dir === "right" ? dir : null);
    };
    window.addEventListener("lepi:drag", onDrag);
    return () => window.removeEventListener("lepi:drag", onDrag);
  }, []);

  // 调试用动作预览入口：PetWindow 的预览面板派发 lepi:preview，detail 为动作名
  useEffect(() => {
    const onPreview = (e: Event) => {
      const action = (e as CustomEvent<string>).detail;
      if (!action) return;
      setPreviewAction(action);
      setPreviewing(true);
      setPreviewTick((n) => n + 1);
    };
    window.addEventListener("lepi:preview", onPreview);
    return () => window.removeEventListener("lepi:preview", onPreview);
  }, []);

  // 右键菜单「变身」：先播特效遮罩，闪光最亮处（约 180ms）切换形态，特效退场时完成变身
  useEffect(() => {
    const onToggle = () => {
      setTransformFx(true);
      window.setTimeout(() => {
        setHumanIndex((n) => (n >= 0 ? -1 : 0));
      }, 180);
      window.setTimeout(() => setTransformFx(false), 540);
    };
    window.addEventListener("lepi:toggle-transform", onToggle);
    return () => window.removeEventListener("lepi:toggle-transform", onToggle);
  }, []);

  const human = humanIndex >= 0;

  // 休息过渡：人形态进入休息期播"站立托腮→蹲下捧番茄"，随后在蹲姿循环段
  // 正向顺序循环摇尾巴（素材首尾同图，无需倒放），不再静止；回到专注期先停循环，
  // 再倒放过渡段做"蹲→站"，末帧与 HUMAN_IDLE 首帧同为站立托腮。
  // 说话/拖拽/庆祝/预览不打断播放进度，仅在显示上短暂让位。
  useEffect(() => {
    setCrouchIndex(-1);
    setCrouchLoopIndex(-1);
    if (!human || !HUMAN_CROUCH.length) {
      crouchPhase.current = "idle";
      return;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      crouchPhase.current = resting ? "hold" : "idle";
      setCrouchIndex(resting ? CROUCH_SETTLE_FRAME - 1 : -1);
      return;
    }
    let cancelled = false;
    let timer = 0;
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        timer = window.setTimeout(resolve, ms);
      });
    (async () => {
      if (resting) {
        if (crouchPhase.current === "idle" || crouchPhase.current === "up") {
          crouchPhase.current = "down";
          // 只播到蹲姿到位帧，尾段的同姿态微抖不再播，直接接循环
          for (let i = 0; i < CROUCH_SETTLE_FRAME; i += 1) {
            if (cancelled) return;
            setCrouchIndex(i);
            await wait(CROUCH_TRANSITION_INTERVAL);
          }
          if (cancelled) return;
        }
        crouchPhase.current = "hold";
        // 蹲姿循环：素材首尾同图，正向顺序循环即可无缝衔接，尾巴单向摇摆不倒放
        if (HUMAN_CROUCH_LOOP.length) {
          setCrouchIndex(-1);
          let i = 0;
          setCrouchLoopIndex(0);
          while (!cancelled) {
            await wait(CROUCH_INTERVAL);
            if (cancelled) return;
            i = (i + 1) % HUMAN_CROUCH_LOOP.length;
            setCrouchLoopIndex(i);
          }
        } else {
          setCrouchIndex(CROUCH_SETTLE_FRAME - 1);
        }
      } else {
        if (crouchPhase.current === "down" || crouchPhase.current === "hold") {
          crouchPhase.current = "up";
          setCrouchLoopIndex(-1);
          // 与 down 对称：从到位帧倒放起身，不播尾段微抖
          for (let i = CROUCH_SETTLE_FRAME - 1; i >= 0; i -= 1) {
            if (cancelled) return;
            setCrouchIndex(i);
            await wait(CROUCH_TRANSITION_INTERVAL);
          }
          if (cancelled) return;
        }
        crouchPhase.current = "idle";
        setCrouchIndex(-1);
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [human, resting]);

  // 预加载并解码，切换姿态时不会出现空白帧
  useEffect(() => {
    Object.values(FRAMES).forEach((url) => {
      const img = new Image();
      img.src = url;
      void img.decode?.().catch(() => undefined);
    });
  }, []);

  // 序列帧按阶段预热：专注期用坐姿/张望，休息期用跑/趴睡。
  // 只在对应阶段驻留，避免启动时一次性常驻 190+ 张大图。
  useEffect(() => {
    const urls = resting
      ? [...RUN, ...SLEEP_DOWN, ...SLEEP_LOOP, ...SLEEP_UP, ...HUMAN_CROUCH, ...HUMAN_CROUCH_LOOP]
      : [...SIT, ...LOOK, ...LOOK2, ...STAND, ...YAWN];
    urls.forEach((url) => {
      const img = new Image();
      img.src = url;
      void img.decode?.().catch(() => undefined);
    });
  }, [resting]);

  useEffect(() => {
    CHEER.forEach((url) => {
      const img = new Image();
      img.src = url;
      void img.decode?.().catch(() => undefined);
    });
  }, []);

  // 人形态按场景选择动作：拖拽「被拽」、庆祝「开心跳跃」、说话「对应姿态的说话循环」、
  // 休息「打盹」、专注「站立托腮思考」；调试预览里可切到坐姿思考；序列缺失时回退站立呼吸。
  const talkModSeq = TALK_MODULES.length ? TALK_MODULES[talkMod % TALK_MODULES.length] : undefined;
  const talkSeq = resting ? HUMAN_TALK_SIT : talkModSeq?.seq ?? [];
  const talkCloseAt = talkModSeq ? Math.floor(talkModSeq.seq.length * talkModSeq.closeAt) : 0;
  // 站位说话且当前段已经进入收手阶段时，播报结束就顺势把这段播完、停在 P0；
  // 播报很短、还在起手阶段就结束时直接切回站姿，避免手突然跳到半空。
  const talkClosingNow = !speaking && talkClosing && !resting && talkCloseAt > 0;
  // 待机序列：托腮循环一圈 + 当前随机动作（动作首末帧都是托腮 P0，硬切无跳变）
  const humanIdle = useMemo(
    () =>
      HUMAN_THINK_STAND.length
        ? [...HUMAN_THINK_STAND, ...(IDLE_VARIANTS[idleVariant % IDLE_VARIANTS.length] ?? [])]
        : HUMAN,
    [idleVariant],
  );
  // 是否处于待机场景：拖拽 / 庆祝 / 说话 / 休息蹲姿 / 调试预览都会让位
  const idleScene =
    !(dragDir && HUMAN_DRAG[dragDir].length) &&
    !(pose === "celebrate" && HUMAN_HAPPY.length) &&
    !(speaking && talkSeq.length) &&
    !talkClosingNow &&
    !(resting && HUMAN_REST.length) &&
    !(previewing && previewAction === "think" && HUMAN_THINK.length);
  // 播报结束的那一帧就决定是否进入收尾。用 layout effect 在浏览器绘制前完成，
  // 不会先闪一帧站姿再跳回来。
  useLayoutEffect(() => {
    if (speaking) {
      wasSpeaking.current = true;
      setTalkClosing(false);
      return;
    }
    if (!wasSpeaking.current) return;
    wasSpeaking.current = false;
    setTalkClosing(Boolean(human && !resting && talkCloseAt > 0 && humanIndex >= talkCloseAt));
  }, [speaking, human, resting, humanIndex, talkCloseAt]);
  // 每段新播报都从第一段动作开始（只跟随 speaking 变化，不能放在会随帧号重跑的 effect 里）
  useLayoutEffect(() => {
    if (speaking) setTalkMod(0);
  }, [speaking]);
  // 通知外层当前是否为人物形态：向上拖拽时要按人物举手帧计算"手掌位置"
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("lepi:form", { detail: human ? "human" : "dog" }));
  }, [human]);
  useEffect(() => {
    if (!human) return;
    // 拖拽优先；庆祝时让位给跳跃，避免播报把庆祝吞掉；其余场景说话优先
    const seq =
      dragDir && HUMAN_DRAG[dragDir].length
        ? HUMAN_DRAG[dragDir]
        : pose === "celebrate" && HUMAN_HAPPY.length
          ? HUMAN_HAPPY
          : speaking && talkSeq.length
            ? talkSeq
            : talkClosingNow
              ? talkSeq
              : resting && HUMAN_REST.length
                ? HUMAN_REST
                : previewing && previewAction === "think" && HUMAN_THINK.length
                  ? HUMAN_THINK
                  : humanIdle.length
                    ? humanIdle
                    : HUMAN;
    seq.forEach((url) => {
      const img = new Image();
      img.src = url;
      void img.decode?.().catch(() => undefined);
    });
    setHumanIndex((n) => (talkClosingNow ? n : 0));
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // 三套动作都已用 loopify 截取「首尾姿态最接近」的一段（接缝差异 ≈ 普通相邻帧），
    // 因此全部正向顺序循环，不做倒放；收尾段顺势往前走，停在最后一帧（P0）。
    const timer = window.setInterval(() => {
      setHumanIndex((n) =>
        talkClosingNow ? Math.min(n + 1, seq.length - 1) : (n + 1) % seq.length,
      );
    }, HUMAN_INTERVAL);
    return () => window.clearInterval(timer);
  }, [human, resting, pose, previewing, previewAction, dragDir, speaking, talkClosingNow, talkSeq, humanIdle]);

  // 待机一整轮（托腮 + 一段动作）播完后，随机换下一个动作：
  // 40% 背手凑近，60% 平分给随机动作池，最近两次不重复，避免连续看到同一个动作。
  useLayoutEffect(() => {
    const last = prevHumanIndex.current;
    prevHumanIndex.current = humanIndex;
    if (!human || !idleScene) return;
    if (last !== humanIdle.length - 1 || humanIndex !== 0) return;
    if (IDLE_VARIANTS.length <= 1) return;
    const nonLean = IDLE_VARIANTS.map((_, i) => i).filter((i) => i !== 0);
    let next = 0;
    if (nonLean.length && Math.random() >= 0.4) {
      const fresh = nonLean.filter((i) => !idleRecent.current.includes(i));
      const pool = fresh.length ? fresh : nonLean;
      next = pool[Math.floor(Math.random() * pool.length)];
      idleRecent.current = [next, ...idleRecent.current].slice(0, 2);
    }
    setIdleVariant(next);
    // 与换变体放在同一次更新里回到第 0 帧，避免先闪一帧新动作的末帧
    setHumanIndex(0);
  }, [humanIndex, human, idleScene, humanIdle.length]);

  // 收尾段播到最后一帧（P0）后，等这一帧显示满一个间隔再切回站姿
  useEffect(() => {
    if (!talkClosingNow || humanIndex < talkSeq.length - 1) return;
    const t = window.setTimeout(() => setTalkClosing(false), HUMAN_INTERVAL);
    return () => window.clearTimeout(t);
  }, [talkClosingNow, humanIndex, talkSeq.length]);

  // 当前说话模块播完（回到 P0）后接下一个模块：四段动作轮播，段与段在 P0 交接
  useEffect(() => {
    if (!human || resting || talkClosingNow || !speaking || talkSeq.length === 0) {
      prevTalkIndex.current = humanIndex;
      return;
    }
    if (
      TALK_MODULE_COUNT > 1 &&
      humanIndex === 0 &&
      prevTalkIndex.current === talkSeq.length - 1
    ) {
      setTalkMod((m) => (m + 1) % TALK_MODULE_COUNT);
    }
    prevTalkIndex.current = humanIndex;
  }, [humanIndex, human, resting, speaking, talkClosingNow, talkSeq]);

  // 说话序列按当前姿态预热：TTS 开始那一刻不再等解码，避免首帧空白
  useEffect(() => {
    if (!human) return;
    talkSeq.forEach((url) => {
      const img = new Image();
      img.src = url;
      void img.decode?.().catch(() => undefined);
    });
  }, [human, talkSeq]);

  // 坐姿循环：专注期常驻（点头+摆尾），休息期仅在"坐摇尾"动作时临时启用。
  // 相位存在 ref 里，切换快慢档不会跳帧；庆祝/摸头/预览期间让位。
  useEffect(() => {
    if (previewing || pose || (!resting && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) {
      setSitIndex(-1);
      return;
    }
    if (resting && !sitFast) {
      setSitIndex(-1);
      return;
    }
    setSitIndex(sitPos.current % SIT.length);
    const timer = window.setInterval(() => {
      sitPos.current = (sitPos.current + 1) % SIT.length;
      setSitIndex(sitPos.current);
    }, sitFast ? SIT_FAST_INTERVAL : SIT_INTERVAL);
    return () => {
      window.clearInterval(timer);
      // 不在这里清索引：快慢档切换会重启本 effect，清掉会闪一帧首帧。
      // 真正停用（休息/预览/庆祝）时由各分支或新 effect 负责置 -1。
    };
  }, [resting, previewing, pose, sitFast]);

  // 庆祝：番茄结束时 PetWindow 会把 pose 置为 celebrate 约 2.5s，这里逐帧播放期待投喂，
  // 播到末帧保持不动（不循环，避免最后一下硬跳）。开启"减少动态效果"时退回静态图。
  useEffect(() => {
    if (previewing) return;
    if (pose !== "celebrate") {
      setCheerIndex(-1);
      return;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let i = 0;
    setCheerIndex(0);
    const timer = window.setInterval(() => {
      i += 1;
      if (i >= CHEER.length) {
        window.clearInterval(timer);
        return;
      }
      setCheerIndex(i);
    }, CHEER_INTERVAL);
    return () => {
      window.clearInterval(timer);
      setCheerIndex(-1);
    };
  }, [pose, previewing]);

  // 趴睡：休息期先播"坐→趴下"过渡，然后趴姿慵懒打盹 ping-pong 常驻循环。
  // 坐摇尾/小跑时由序列帧覆盖显示，不会被看到；进入专注期由专注期 effect 播 UP 段起身。
  useEffect(() => {
    if (previewing) return;
    if (!resting) {
      setSleepDownIndex(-1);
      setSleepIndex(-1);
      return;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let cancelled = false;
    let timer = 0;
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        timer = window.setTimeout(resolve, ms);
      });
    (async () => {
      // 趴下过渡（首帧与坐姿 idle 衔接，播完正好是 LOOP 的趴姿）
      for (let i = 0; i < SLEEP_DOWN.length; i += 1) {
        if (cancelled) return;
        setSleepDownIndex(i);
        await wait(SLEEP_DOWN_INTERVAL);
      }
      if (cancelled) return;
      setSleepDownIndex(-1);
      // 慵懒呼吸：ping-pong 往返，端点不跳变
      let i = 0;
      let dir = 1;
      setSleepIndex(0);
      while (!cancelled) {
        await wait(SLEEP_LOOP_INTERVAL);
        if (cancelled) return;
        i += dir;
        if (i >= SLEEP_LOOP.length - 1) dir = -1;
        else if (i <= 0) dir = 1;
        setSleepIndex(i);
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      setSleepDownIndex(-1);
      setSleepIndex(-1);
    };
  }, [resting, previewing]);

  // 专注期：开场先站起来一下，之后在待机空档里随机做小动作。
  // 所有动作串行执行，任何时刻只有一个姿态在屏，坐姿/站姿不会同时出现。
  useEffect(() => {
    if (resting || previewing) return;
    setFrame("idle");
    if (pose) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let cancelled = false;
    const timers: number[] = [];

    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        timers.push(window.setTimeout(resolve, ms));
      });

    // 左右张望：两段视频随机二选一，整段播完再回坐姿。
    // 素材已按 idle 帽心锚定，身体不位移，首末帧与坐姿剪影接近，无需交叉淡化。
    const playLook = async () => {
      const which = Math.random() < 0.5 ? 0 : 1;
      const seq = which === 0 ? LOOK : LOOK2;
      setLookSeq(which);
      for (let i = 0; i < seq.length; i += 1) {
        if (cancelled) return;
        setLookIndex(i);
        await wait(LOOK_INTERVAL);
      }
      if (cancelled) return;
      setLookIndex(-1);
    };

    // 摇尾巴：不换素材，直接把坐姿序列切到快档，跑两个摆尾周期再回慢档。
    const playTail = async () => {
      setSitFast(true);
      await wait(SIT.length * SIT_FAST_INTERVAL * 2);
      if (cancelled) return;
      setSitFast(false);
      await wait(60);
    };

    // 站立期待：坐姿起身 → 摇尾歪头吐舌 → 坐回。首末帧与 idle 衔接，整段约 4.5s。
    const playStand = async (cycles: number) => {
      for (let c = 0; c < cycles; c += 1) {
        for (let i = 0; i < STAND.length; i += 1) {
          if (cancelled) return;
          setStandIndex(i);
          await wait(STAND_INTERVAL);
        }
      }
      if (cancelled) return;
      setStandIndex(-1);
    };

    // 打哈欠：坐着打一个大哈欠再坐回原姿，首末帧与 idle 衔接，整段约 3s。
    const playYawn = async () => {
      for (let i = 0; i < YAWN.length; i += 1) {
        if (cancelled) return;
        setYawnIndex(i);
        await wait(YAWN_INTERVAL);
      }
      if (cancelled) return;
      setYawnIndex(-1);
    };

    const loop = async () => {
      // 从休息期的趴睡坐回：先播"趴→坐回"过渡段，再进入开场/动作池
      if (wasSleeping.current) {
        wasSleeping.current = false;
        for (let i = 0; i < SLEEP_UP.length; i += 1) {
          if (cancelled) return;
          setSleepUpIndex(i);
          await wait(SLEEP_UP_INTERVAL);
        }
        if (cancelled) return;
        setSleepUpIndex(-1);
      }
      // 开场（每次启动只一次）：先四脚站立晃尾巴吐舌头打个招呼，再坐回去
      if (!greeted.current) {
        greeted.current = true;
        await wait(1200);
        if (cancelled) return;
        await playStand(1);
        if (cancelled) return;
        setFrame("idle");
        await wait(600 + Math.random() * 1200);
      } else {
        await wait(1500 + Math.random() * 2000);
      }
      if (cancelled) return;

      let last = "";
      while (!cancelled) {
        const options = ["tail", "yawn", "look", "stand"].filter(
          (o) => o !== last,
        );
        const kind = options[Math.floor(Math.random() * options.length)];
        last = kind;

        if (kind === "tail") await playTail();
        else if (kind === "look") await playLook();
        else if (kind === "yawn") await playYawn();
        else await playStand(1);
        if (cancelled) return;
        setFrame("idle");
        await wait(IDLE_GAP_MIN + Math.random() * (IDLE_GAP_MAX - IDLE_GAP_MIN));
      }
    };

    void loop();

    return () => {
      cancelled = true;
      timers.forEach((t) => window.clearTimeout(t));
      setFrame("idle");
      setLookIndex(-1);
      setSitFast(false);
      setStandIndex(-1);
      setYawnIndex(-1);
      setSleepUpIndex(-1);
    };
  }, [pose, resting, previewing]);

  // 休息期：趴睡为主，隔一会儿起来做一次小活动——原地小跑两圈，或坐起来快摇两轮尾巴，
  // 做完再趴回去。专注期不出现这两种动作（专注期的动作队列在另一个 effect 里）。
  useEffect(() => {
    if (!resting) {
      setRunIndex(-1);
      setSitFast(false);
      return;
    }
    if (previewing) return;
    setFrame("sleep");
    wasSleeping.current = true;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let cancelled = false;
    const timers: number[] = [];
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        timers.push(window.setTimeout(resolve, ms));
      });

    // 慵懒趴回去：坐姿（或站姿小跑结束）→ 播"趴下"过渡段，再由趴睡循环接管
    const playSleepDown = async () => {
      for (let i = 0; i < SLEEP_DOWN.length; i += 1) {
        if (cancelled) return;
        setSleepDownIndex(i);
        await wait(SLEEP_DOWN_INTERVAL);
      }
      if (cancelled) return;
      setSleepDownIndex(-1);
      setFrame("sleep");
    };

    const playRun = async (cycles: number) => {
      for (let c = 0; c < cycles; c += 1) {
        for (let i = 0; i < RUN.length; i += 1) {
          if (cancelled) return;
          setRunIndex(i);
          await wait(RUN_INTERVAL);
        }
      }
      if (cancelled) return;
      setRunIndex(-1);
      await playSleepDown();
    };

    const playWag = async (cycles: number) => {
      setFrame("idle");
      setSitFast(true);
      await wait(SIT.length * SIT_FAST_INTERVAL * cycles);
      if (cancelled) return;
      setSitFast(false);
      await playSleepDown();
    };

    const loop = async () => {
      await wait(7000 + Math.random() * 4000);
      let last = "";
      while (!cancelled) {
        const kind =
          last === "run"
            ? "wag"
            : last === "wag"
              ? "run"
              : Math.random() < 0.5
                ? "run"
                : "wag";
        last = kind;
        if (kind === "run") await playRun(2);
        else await playWag(2);
        if (cancelled) return;
        await wait(12000 + Math.random() * 8000);
      }
    };
    void loop();

    return () => {
      cancelled = true;
      timers.forEach((t) => window.clearTimeout(t));
      setRunIndex(-1);
      setSitFast(false);
    };
  }, [resting, previewing]);

  // 调试预览：按动作名串行播放一次，期间正常调度的 effect 都已挂起
  useEffect(() => {
    if (!previewing || !previewAction) return;
    let cancelled = false;
    const timers: number[] = [];
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        timers.push(window.setTimeout(resolve, ms));
      });
    const clearAll = () => {
      setSitIndex(-1);
      setSitFast(false);
      setLookIndex(-1);
      setRunIndex(-1);
      setCheerIndex(-1);
      setSleepIndex(-1);
      setSleepDownIndex(-1);
      setSleepUpIndex(-1);
      setStandIndex(-1);
      setYawnIndex(-1);
    };
    const playSit = async (interval: number, cycles: number) => {
      setFrame("idle");
      for (let c = 0; c < cycles; c += 1) {
        for (let i = 0; i < SIT.length; i += 1) {
          if (cancelled) return;
          setSitIndex(i);
          await wait(interval);
        }
      }
    };
    const playLook = async () => {
      const which = Math.random() < 0.5 ? 0 : 1;
      const seq = which === 0 ? LOOK : LOOK2;
      setLookSeq(which);
      for (let i = 0; i < seq.length; i += 1) {
        if (cancelled) return;
        setLookIndex(i);
        await wait(LOOK_INTERVAL);
      }
    };
    const playIndexed = async (
      kind: "run" | "cheer" | "sleep" | "stand" | "yawn",
      interval: number,
      cycles: number,
    ) => {
      const len =
        kind === "run"
          ? RUN.length
          : kind === "cheer"
            ? CHEER.length
            : kind === "stand"
              ? STAND.length
              : kind === "yawn"
                ? YAWN.length
                : SLEEP_LOOP.length;
      for (let c = 0; c < cycles; c += 1) {
        for (let i = 0; i < len; i += 1) {
          if (cancelled) return;
          if (kind === "run") setRunIndex(i);
          else if (kind === "cheer") setCheerIndex(i);
          else if (kind === "stand") setStandIndex(i);
          else if (kind === "yawn") setYawnIndex(i);
          else setSleepIndex(i);
          await wait(interval);
        }
      }
    };

    const runPreview = async () => {
      clearAll();
      await wait(30);
      switch (previewAction) {
        case "idle":
          await playSit(SIT_INTERVAL, 2);
          break;
        case "stand":
          await playIndexed("stand", STAND_INTERVAL, 1);
          break;
        case "yawn":
          await playIndexed("yawn", YAWN_INTERVAL, 1);
          break;
        case "tail":
          await playSit(SIT_FAST_INTERVAL, 2);
          break;
        case "look":
          await playLook();
          break;
        case "sleep":
          setFrame("sleep");
          await wait(2600);
          break;
        case "sleep-breath": {
          // 完整链路预览：趴下 → 慵懒呼吸半轮 → 坐回
          for (let i = 0; i < SLEEP_DOWN.length; i += 1) {
            if (cancelled) return;
            setSleepDownIndex(i);
            await wait(SLEEP_DOWN_INTERVAL);
          }
          if (cancelled) return;
          setSleepDownIndex(-1);
          setFrame("sleep");
          for (let i = 0; i < SLEEP_LOOP.length; i += 1) {
            if (cancelled) return;
            setSleepIndex(i);
            await wait(SLEEP_LOOP_INTERVAL / 2);
          }
          if (cancelled) return;
          setSleepIndex(-1);
          for (let i = 0; i < SLEEP_UP.length; i += 1) {
            if (cancelled) return;
            setSleepUpIndex(i);
            await wait(SLEEP_UP_INTERVAL);
          }
          if (cancelled) return;
          setSleepUpIndex(-1);
          break;
        }
        case "run":
          await playIndexed("run", RUN_INTERVAL, 2);
          break;
        case "wag":
          await playSit(SIT_FAST_INTERVAL, 2);
          break;
        case "celebrate":
          await playIndexed("cheer", CHEER_INTERVAL, 1);
          break;
        default:
          await wait(200);
      }
      if (cancelled) return;
      clearAll();
      setFrame(resting ? "sleep" : "idle");
      setPreviewing(false);
    };
    void runPreview();

    return () => {
      cancelled = true;
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [previewing, previewAction, previewTick, resting]);

  const celebrating =
    (pose === "celebrate" || (previewing && previewAction === "celebrate")) &&
    cheerIndex >= 0;
  const running = runIndex >= 0;
  const looking = lookIndex >= 0;
  const showSit = frame === "idle" && sitIndex >= 0;
  const sleeping = frame === "sleep" && sleepIndex >= 0;
  const sleepDown = sleepDownIndex >= 0;
  const sleepUp = sleepUpIndex >= 0;
  const standing = standIndex >= 0;
  const yawning = yawnIndex >= 0;
  // 序列帧播放时关掉整图的浮沉/呼吸，否则两层运动会叠成抖动
  const animated =
    human || celebrating || running || looking || showSit || sleeping || sleepDown || sleepUp || standing || yawning;
  // 休息期醒着的动作要收起 zzz；专注期的坐姿不算
  const moving = running || looking || (showSit && resting);
  const lookFrames = lookSeq === 0 ? LOOK : LOOK2;
  // 人形态按场景选择动作：拖拽「被拽」、庆祝「开心跳跃」、说话「说话循环 / 收尾段」、
  // 休息「打盹」、专注「站立托腮思考」、调试预览「坐姿思考」
  const humanSeq =
    dragDir && HUMAN_DRAG[dragDir].length
      ? HUMAN_DRAG[dragDir]
      : pose === "celebrate" && HUMAN_HAPPY.length
        ? HUMAN_HAPPY
        : speaking && talkSeq.length
          ? talkSeq
          : talkClosingNow
            ? talkSeq
            : resting && HUMAN_REST.length
              ? HUMAN_REST
              : previewing && previewAction === "think" && HUMAN_THINK.length
                ? HUMAN_THINK
                : humanIdle.length
                  ? humanIdle
                  : HUMAN;
  // 蹲姿显示：过渡段(crouchIndex)或循环段(crouchLoopIndex)任一有效即接管；
  // 说话/拖拽/庆祝期间照常让位，但相位继续推进，说完后回到当前蹲姿帧。
  const crouchActive =
    (crouchIndex >= 0 || crouchLoopIndex >= 0) &&
    !(dragDir && HUMAN_DRAG[dragDir].length) &&
    !(pose === "celebrate" && HUMAN_HAPPY.length) &&
    !(speaking && talkSeq.length) &&
    !talkClosingNow &&
    !(previewing && previewAction === "think" && HUMAN_THINK.length);
  const src = human
    ? crouchActive
      ? crouchLoopIndex >= 0
        ? HUMAN_CROUCH_LOOP[crouchLoopIndex % HUMAN_CROUCH_LOOP.length]
        : HUMAN_CROUCH[crouchIndex % HUMAN_CROUCH.length]
      : humanSeq[humanIndex % humanSeq.length]
    : celebrating
      ? CHEER[cheerIndex]
      : looking
        ? lookFrames[lookIndex]
        : running
          ? RUN[runIndex]
          : showSit
            ? SIT[sitIndex]
            : sleepUp
              ? SLEEP_UP[sleepUpIndex]
              : sleepDown
                ? SLEEP_DOWN[sleepDownIndex]
                : sleeping
                  ? SLEEP_LOOP[sleepIndex]
                  : standing
                    ? STAND[standIndex]
                    : yawning
                      ? YAWN[yawnIndex]
                      : FRAMES[frame];

  return (
    <div
      className={`lepi-pet${animated ? " is-frames" : ""}${moving ? " is-motion" : ""}${
        transformFx ? " lepi-transforming" : ""
      }${human ? " is-human" : ""}`}
      data-drag={dragDir ?? undefined}
    >
      <div className="lepi-shadow" aria-hidden="true" />

      <div className="lepi-float">
        <img className="lepi-img" src={src} alt="" draggable={false} />
      </div>

      {transformFx ? (
        <div className="lepi-transform" aria-hidden="true">
          {[
            { l: "50%", t: "42%", w: 96, h: 96, d: 0 },
            { l: "16%", t: "30%", w: 66, h: 66, d: 70 },
            { l: "74%", t: "24%", w: 72, h: 72, d: 110 },
            { l: "22%", t: "64%", w: 80, h: 80, d: 140 },
            { l: "68%", t: "62%", w: 60, h: 60, d: 90 },
            { l: "42%", t: "10%", w: 56, h: 56, d: 50 },
          ].map((c, i) => (
            <span
              key={i}
              className="lt-smoke"
              style={{
                left: c.l,
                top: c.t,
                width: c.w,
                height: c.h,
                animationDelay: `${c.d}ms`,
              }}
            />
          ))}
        </div>
      ) : null}

      <div className="lepi-zzz" aria-hidden="true">
        <i>z</i>
        <i>z</i>
        <i>z</i>
      </div>

      <svg className="lepi-stars" viewBox="0 0 160 240" aria-hidden="true">
        <path d="M26 26 l3.4 8 8 3.4 -8 3.4 -3.4 8 -3.4 -8 -8 -3.4 8 -3.4 z" fill="#f4b860" />
        <path d="M134 50 l2.6 6 6 2.6 -6 2.6 -2.6 6 -2.6 -6 -6 -2.6 6 -2.6 z" fill="#ef6f63" />
        <path d="M146 100 l2 4.8 4.8 2 -4.8 2 -2 4.8 -2 -4.8 -4.8 -2 4.8 -2 z" fill="#9d8cd6" />
        <path d="M14 108 l2 4.8 4.8 2 -4.8 2 -2 4.8 -2 -4.8 -4.8 -2 4.8 -2 z" fill="#7cc4b5" />
        <circle cx="112" cy="20" r="3" fill="#f4b860" />
        <circle cx="44" cy="118" r="2.4" fill="#ef8fa0" />
      </svg>

      <svg className="lepi-hearts" viewBox="0 0 160 240" aria-hidden="true">
        <path
          d="M24 54 c0 -5 -7 -8 -9 -3 c-2 -5 -9 -2 -9 3 c0 6 9 10 9 10 s9 -4 9 -10 z"
          fill="#ff8f92"
        />
        <path
          d="M138 72 c0 -4 -6 -6 -7 -2 c-2 -4 -8 -2 -8 2 c0 5 8 8 8 8 s7 -3 7 -8 z"
          fill="#ff9f9a"
        />
        <path
          d="M20 126 c0 -3 -4 -4 -5 -1 c-1 -3 -5 -1 -5 1 c0 3 5 5 5 5 s5 -2 5 -5 z"
          fill="#ffb3ac"
        />
      </svg>
    </div>
  );
}
