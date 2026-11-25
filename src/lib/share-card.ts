import lepiSit from "../assets/lepi/lepi-sit-01.png";

export type ShareStyle = "毒舌" | "软萌" | "腹黑" | "一本正经";
export type ShareKind = "成就" | "拖沓" | "无用功";

export interface ShareData {
  date: string; // MM月DD日
  pomodoros: number; // 今日番茄
  focusMin: number; // 今日专注分钟
  weekPomos: number; // 近 7 天番茄
  weekMinutes: number; // 近 7 天分钟
  streak: number; // 连续天数
  staleTodos: number; // 创建超过 3 天仍未完成的任务数
  weekBars: number[]; // 近 7 天番茄数，用于卡片小柱状图
}

export const SHARE_STYLES: ShareStyle[] = ["毒舌", "软萌", "腹黑", "一本正经"];

/** 按数据自动选卡：有料→成就，有陈年欠账→拖沓，今天躺平→无用功 */
export function pickKind(d: ShareData): ShareKind {
  if (d.pomodoros >= 4 || d.streak >= 3) return "成就";
  if (d.staleTodos >= 1) return "拖沓";
  if (d.pomodoros === 0) return "无用功";
  return "成就";
}

const TEMPLATES: Record<ShareStyle, Record<ShareKind, string[]>> = {
  毒舌: {
    成就: [
      "行吧，{p}个番茄，算是没白吃饭。",
      "难得见你正经干活，{m}分钟，我先愣一下。",
      "今天居然攒下{p}个番茄，太阳打西边出来了？",
    ],
    拖沓: [
      "{stale}件事拖了三天还躺着，你自己心里没数吗？",
      "任务单都快长毛了，{stale}个还没动，佩服。",
      "创建三天了还在待办里睡大觉，{stale}件事，就问你慌不慌。",
    ],
    无用功: [
      "今天{p}个番茄，主打一个原地干坐。",
      "番茄数：{p}。我敷衍你也得装一下惊愕是吧。",
      "今日产出≈空气。{m}分钟，全花在开小差上了？",
    ],
  },
  软萌: {
    成就: [
      "哇！{p}个番茄！你今天超棒，抱抱你～",
      "专注了{m}分钟呢，小团子给你竖尾巴尖尖！",
      "连续{streak}天都有番茄，你是我最骄傲的主人！",
    ],
    拖沓: [
      "那{stale}件小事一直没人理，它们有点想你了啦……",
      "呜，{stale}个待办等你三天了，摸完头就去做嘛～",
      "有个小任务在待办里打了好久的滚，去看看它好不好？",
    ],
    无用功: [
      "今天{p}个番茄……没关系，明天我们再努力一点点！",
      "休息也是可以的哦，{m}分钟里你一定在想好事吧～",
      "今天先摸鱼啦，团子陪你，明天一起冲鸭！",
    ],
  },
  腹黑: {
    成就: [
      "啧，{p}个番茄而已，尾巴都翘起来了？继续吧，我就静静看着。",
      "哟，{m}分钟，看来奖励一根骨头不是不行。",
      "别急着得意，今天{p}个，离让我刮目相看还差得远呢。",
    ],
    拖沓: [
      "{stale}件事躺了三天，我什么都看见了，就是不说。",
      "呵，待办栏又厚了一点呢，{stale}个，慢慢拖，我等得起。",
      "你的『明天再做』快攒成连续剧了，{stale}集了哦。",
    ],
    无用功: [
      "{p}个番茄？嗯，我假装没看见你摸鱼的样子。",
      "今天{m}分钟的『专注』，眼珠子倒是转了挺多次。",
      "躺平也挺好，反正明天你也未必起来。",
    ],
  },
  一本正经: {
    成就: [
      "今日完成{p}个番茄，累计专注{m}分钟，数据表现稳定。",
      "连续{streak}天保持专注记录，建议维持当前节奏。",
      "本周累计{wp}个番茄，执行情况良好，继续保持。",
    ],
    拖沓: [
      "检测到{stale}项任务创建超过三天仍未开始，建议今日优先处理。",
      "待办队列存在积压：{stale}项，预计处理成本正在上升。",
      "提示：{stale}项任务长期处于待办状态，请评估其优先级。",
    ],
    无用功: [
      "今日完成{p}个番茄，专注{m}分钟，数据偏低。",
      "今日无有效专注记录，建议明日设定最低目标。",
      "本周累计{wp}个番茄，今日贡献为零，请合理安排时间。",
    ],
  },
};

export function composeText(style: ShareStyle, kind: ShareKind, d: ShareData): string {
  const pool = TEMPLATES[style][kind];
  const line = pool[Math.floor(Math.random() * pool.length)];
  const body = line
    .replace("{p}", String(d.pomodoros))
    .replace("{m}", String(d.focusMin))
    .replace("{streak}", String(d.streak))
    .replace("{stale}", String(d.staleTodos))
    .replace("{wp}", String(d.weekPomos));

  const head =
    kind === "成就"
      ? `${d.date} 专注成就`
      : kind === "拖沓"
        ? `${d.date} 拖沓实录`
        : `${d.date} 无用功鉴定`;
  const footer = `今日 ${d.pomodoros} 番茄 · 专注 ${d.focusMin} 分钟｜本周 ${d.weekPomos} 番茄 · ${d.weekMinutes} 分钟`;
  return `【${head}】\n${body}\n${footer}\n—— 来自团子番茄 · Lepi`;
}

/** 画布尺寸与布局常量 */
const W = 640;
const H = 800;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapLine(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const ch of text) {
    if (ctx.measureText(cur + ch).width > maxWidth && cur) {
      lines.push(cur);
      cur = ch;
    } else {
      cur += ch;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

const KIND_THEME: Record<ShareKind, { from: string; to: string; tag: string }> = {
  成就: { from: "#f9a58e", to: "#e2554c", tag: "🏆 成就卡" },
  拖沓: { from: "#e8b96f", to: "#c97a2e", tag: "🐌 拖沓卡" },
  无用功: { from: "#9db8ad", to: "#5c8a78", tag: "🐟 无用功卡" },
};

/** 离屏 canvas 绘制 640×800 分享卡，返回 PNG dataURL */
export async function renderShareCard(
  style: ShareStyle,
  kind: ShareKind,
  d: ShareData,
): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 不可用");

  const theme = KIND_THEME[kind];

  // 背景：斜向渐变 + 半透明装饰圆
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, theme.from);
  bg.addColorStop(1, theme.to);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.beginPath();
  ctx.arc(W - 90, 110, 150, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(60, H - 120, 110, 0, Math.PI * 2);
  ctx.fill();

  // 顶部标签
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  roundRect(ctx, 40, 48, 168, 40, 20);
  ctx.fill();
  ctx.fillStyle = "#3c2a24";
  ctx.font = "600 20px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText(theme.tag, 58, 69);

  // 日期 + 风格角标
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.font = "16px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(`${d.date} · ${style}口吻`, 40, 128);

  // 主文案
  const headline = TEMPLATES[style][kind][
    Math.floor(Math.random() * TEMPLATES[style][kind].length)
  ]
    .replace("{p}", String(d.pomodoros))
    .replace("{m}", String(d.focusMin))
    .replace("{streak}", String(d.streak))
    .replace("{stale}", String(d.staleTodos))
    .replace("{wp}", String(d.weekPomos));
  ctx.font = "600 30px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillStyle = "#fffdfa";
  const lines = wrapLine(ctx, headline, W - 120);
  let y = 200;
  for (const ln of lines) {
    ctx.fillText(ln, 40, y);
    y += 48;
  }

  // 数据块
  ctx.fillStyle = "rgba(255,255,255,0.18)";
  roundRect(ctx, 40, y + 16, W - 80, 128, 18);
  ctx.fill();
  const items: Array<[string, string]> = [
    ["今日番茄", `${d.pomodoros}`],
    ["专注分钟", `${d.focusMin}`],
    ["连续天数", `${d.streak}`],
    ["本周番茄", `${d.weekPomos}`],
  ];
  items.forEach(([label, num], i) => {
    const cx = 40 + 66 + i * 140;
    ctx.fillStyle = "rgba(255,255,255,0.78)";
    ctx.font = "12px 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(label, cx, y + 62);
    ctx.fillStyle = "#fffdfa";
    ctx.font = "700 34px 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.fillText(num, cx, y + 102);
    ctx.textAlign = "left";
  });

  // 近 7 天迷你柱状图
  const chartY = y + 190;
  ctx.fillStyle = "rgba(255,255,255,0.78)";
  ctx.font = "13px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText("近 7 天番茄", 40, chartY);
  const bars = d.weekBars;
  const maxBar = Math.max(1, ...bars);
  const barW = 44;
  const gap = (W - 80 - barW * 7) / 6;
  const chartH = 90;
  bars.forEach((v, i) => {
    const x = 40 + i * (barW + gap);
    const h = v === 0 ? 6 : Math.max(12, (v / maxBar) * chartH);
    ctx.fillStyle = "rgba(255,255,255,0.28)";
    roundRect(ctx, x, chartY + 40 + chartH - h, barW, h, 8);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.font = "12px 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(String(v), x + barW / 2, chartY + 40 + chartH + 20);
    ctx.textAlign = "left";
  });

  // 宠物立绘
  const img = new Image();
  img.src = lepiSit;
  await new Promise<void>((resolve) => {
    if (img.complete) return resolve();
    img.onload = () => resolve();
    img.onerror = () => resolve(); // 加载失败就不画，卡片仍然完整
  });
  if (img.naturalWidth > 0) {
    const ih = 190;
    const iw = (img.naturalWidth / img.naturalHeight) * ih;
    ctx.drawImage(img, W - iw - 28, H - ih - 78, iw, ih);
  }

  // 底部水印
  ctx.fillStyle = "rgba(255,255,255,0.82)";
  ctx.font = "15px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText("团子番茄 · Lepi 陪你专注", 40, H - 44);

  return canvas.toDataURL("image/png");
}

/** 复制纯文本：clipboard API 失败时回落 textarea + execCommand */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}
