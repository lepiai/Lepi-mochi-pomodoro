import { useEffect, useRef, useState, type ReactNode } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { disable, enable, isEnabled } from "@tauri-apps/plugin-autostart";
import { getVersion } from "@tauri-apps/api/app";
import { settingsApi, uiApi, type Settings } from "../../lib/tauri";
import { EVT } from "../../lib/events";
import { useAppStore } from "../../stores/app";
import { CheckIcon, CloseIcon } from "./icons";

const ONLINE_VOICES = [
  { id: "zh-CN-XiaoxiaoNeural", label: "晓晓 · 温柔女声（在线神经语音）" },
  { id: "zh-CN-XiaoyiNeural", label: "晓伊 · 活泼女声（在线神经语音）" },
  { id: "zh-CN-YunxiNeural", label: "云希 · 清朗男声（在线神经语音）" },
  { id: "zh-CN-YunjianNeural", label: "云健 · 沉稳男声（在线神经语音）" },
];

const LOCAL_VOICE = { id: "local", label: "本地系统语音 · 离线兜底（机械感较强）" };

const VOICES = [...ONLINE_VOICES, LOCAL_VOICE];

function voiceLabel(id: string): string {
  return VOICES.find((v) => v.id === id)?.label ?? id;
}

function isOnline(engine: string): boolean {
  return engine.startsWith("online");
}

function Switch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      className={`switch ${checked ? "on" : ""}`}
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
    >
      <span className="knob" />
    </button>
  );
}

function Stepper({
  value,
  min,
  max,
  suffix,
  step = 1,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  suffix: string;
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="stepper">
      <button onClick={() => onChange(Math.max(min, value - step))} aria-label="减少">
        −
      </button>
      <span>
        {Number(value.toFixed(2))}
        <em>{suffix}</em>
      </span>
      <button onClick={() => onChange(Math.min(max, value + step))} aria-label="增加">
        ＋
      </button>
    </div>
  );
}

function Row({
  label,
  desc,
  children,
}: {
  label: string;
  desc?: string;
  children: ReactNode;
}) {
  return (
    <div className="setting-row">
      <div className="setting-text">
        <span>{label}</span>
        {desc && <small>{desc}</small>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

export function SettingsTab() {
  const settings = useAppStore((s) => s.settings);
  const applySettings = useAppStore((s) => s.applySettings);
  const [draft, setDraft] = useState<Settings | null>(settings);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [testing, setTesting] = useState(false);
  const [voiceNote, setVoiceNote] = useState("");
  const [version, setVersion] = useState("");
  const savedTimer = useRef<number | null>(null);

  // 翻译相关状态
  const [translateTesting, setTranslateTesting] = useState(false);
  const [translateNote, setTranslateNote] = useState<string>("");

  // 语音对话状态：实时显示录音/识别/说话阶段
  const [voiceChatPhase, setVoiceChatPhase] = useState<{ phase: string; text: string } | null>(null);
  const [voiceRecTesting, setVoiceRecTesting] = useState(false);
  const [comfyTesting, setComfyTesting] = useState(false);
  const [comfyNote, setComfyNote] = useState("");

  const toggleVoiceRecord = async () => {
    setVoiceRecTesting(true);
    try {
      await settingsApi.voiceChatRecordToggle();
    } catch (e) {
      setError(`录音测试失败：${String(e)}`);
    } finally {
      setVoiceRecTesting(false);
    }
  };

  // 本地 ComfyUI：先把输入框里的地址即时落盘，再探测连通性（5 秒内出结果）
  const testComfy = async () => {
    if (!draft?.voiceChat) return;
    setComfyTesting(true);
    setComfyNote("");
    setError("");
    try {
      await settingsApi.saveVoiceChat(draft.voiceChat);
      const msg = await settingsApi.voiceChatComfyTest();
      setComfyNote(`✅ ${msg}`);
    } catch (e) {
      setComfyNote(`❌ ${String(e)}`);
    } finally {
      setComfyTesting(false);
    }
  };

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<{ phase: string; text: string }>(EVT.voiceChatStatus, (e) => {
      if (disposed) return;
      setVoiceChatPhase({ phase: e.payload.phase, text: e.payload.text });
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    void getVersion()
      .then(setVersion)
      .catch(() => {
        /* 版本读取失败时不展示 */
      });
  }, []);

  useEffect(() => {
    void isEnabled()
      .then(setAutostart)
      .catch(() => setAutostart(null));
    return () => {
      if (savedTimer.current) window.clearTimeout(savedTimer.current);
    };
  }, []);

  // 监听后端翻译状态事件 + mount 时主动拉一次初始状态
  // （setup 阶段 emit 的 translate://status 早于 React mount → useEffect 里 listen 时事件已丢）
  useEffect(() => {
    let disposed = false;
    const unlisteners: UnlistenFn[] = [];

    // 1. 主动拉取当前状态（兜底 setup 阶段错过的事件）
    void settingsApi
      .translateStatusGet()
      .then((s) => {
        if (disposed) return;
        if (!s.enabled) return; // 未启用就不显示状态
        if (s.lastKind === "success") {
          setTranslateNote(`✅ ${s.lastText.slice(0, 80)}${s.lastText.length > 80 ? "…" : ""}`);
        } else if (s.lastKind === "error") {
          setTranslateNote(`❌ ${s.lastText}`);
        } else if (s.lastKind === "translating") {
          setTranslateNote("⏳ 正在翻译…");
        }
      })
      .catch(() => {
        /* 命令不存在或启动竞态：忽略，靠事件兜底 */
      });

    // 2. 后续事件推送（划词翻译/测试按钮等）
    (async () => {
      const unlisten = await listen<Record<string, unknown>>("translate://status", (e) => {
        if (disposed) return;
        const p = e.payload;
        if (p.kind !== "last_result") return;
        const lk = p.lastKind as string | undefined;
        const txt = (p.lastText as string | undefined) ?? "";
        if (lk === "success") {
          setTranslateNote(`✅ ${txt.slice(0, 80)}${txt.length > 80 ? "…" : ""}`);
        } else if (lk === "error") {
          setTranslateNote(`❌ ${txt}`);
        } else if (lk === "translating") {
          setTranslateNote("⏳ 正在翻译…");
        }
      });
      if (!disposed) unlisteners.push(unlisten);
    })();

    return () => {
      disposed = true;
      unlisteners.forEach((fn) => fn());
    };
  }, []);

  if (!draft) return <div className="settings-loading">正在读取设置…</div>;

  const dirty = settings ? JSON.stringify(draft) !== JSON.stringify(settings) : true;

  const patch = (fn: (d: Settings) => Settings) => {
    setDraft((prev) => (prev ? fn(structuredClone(prev)) : prev));
    setSaved(false);
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await applySettings(draft);
      setSaved(true);
      if (savedTimer.current) window.clearTimeout(savedTimer.current);
      savedTimer.current = window.setTimeout(() => setSaved(false), 2200);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  };

  const toggleAutostart = async (next: boolean) => {
    try {
      if (next) await enable();
      else await disable();
      setAutostart(await isEnabled());
    } catch (e) {
      setAutostart(null);
      setError(`开机自启设置失败：${String(e)}`);
    }
  };

  // 音色选择立即落盘：阶段播报与试听马上用新音色，不必先点「保存设置」
  const chooseVoice = (voice: string) => {
    patch((d) => ({ ...d, voice: { ...d.voice, voice } }));
    void settingsApi.saveVoice(voice, draft.voice.rate).catch((e) => {
      setError(`音色保存失败：${String(e)}`);
    });
  };

  const testVoice = async () => {
    setTesting(true);
    setError("");
    setVoiceNote("");
    try {
      // 试听前把当前下拉里的音色/语速写入后端，听到的一定是选中的那个
      await settingsApi.saveVoice(draft.voice.voice, draft.voice.rate);
      const report = await uiApi.voiceTest();
      const engine = isOnline(report.engine) ? "在线神经语音" : "本地系统语音";
      setVoiceNote(
        `上次试听 · ${engine} · ${report.voice} · ${(report.ms / 1000).toFixed(1)} 秒`,
      );
    } catch (e) {
      setError(`语音播报失败：${String(e)}`);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="settings-tab">
      <section className="card settings-card">
        <h3 className="section-title">专注节奏</h3>
        <Row label="专注时长">
          <Stepper
            value={draft.durations.focusMin}
            min={1}
            max={180}
            suffix="分"
            onChange={(v) => patch((d) => ({ ...d, durations: { ...d.durations, focusMin: v } }))}
          />
        </Row>
        <Row label="短休息">
          <Stepper
            value={draft.durations.shortMin}
            min={1}
            max={60}
            suffix="分"
            onChange={(v) => patch((d) => ({ ...d, durations: { ...d.durations, shortMin: v } }))}
          />
        </Row>
        <Row label="长休息">
          <Stepper
            value={draft.durations.longMin}
            min={1}
            max={90}
            suffix="分"
            onChange={(v) => patch((d) => ({ ...d, durations: { ...d.durations, longMin: v } }))}
          />
        </Row>
        <Row label="每几个番茄后长休息" desc="到点后自动切换阶段">
          <Stepper
            value={draft.longBreakEvery}
            min={2}
            max={8}
            suffix="个"
            onChange={(v) => patch((d) => ({ ...d, longBreakEvery: v }))}
          />
        </Row>
        <Row label="阶段结束后自动开始" desc="关闭后需要手动点开始">
          <Switch
            checked={draft.behavior.autoContinue}
            onChange={(v) => patch((d) => ({ ...d, behavior: { ...d.behavior, autoContinue: v } }))}
          />
        </Row>
      </section>

      <section className="card settings-card">
        <h3 className="section-title">提醒与声音</h3>
        <Row label="阶段提示音" desc="本地合成，离线可用">
          <Switch
            checked={draft.sound.enabled}
            onChange={(v) => patch((d) => ({ ...d, sound: { ...d.sound, enabled: v } }))}
          />
        </Row>
        <Row label="提示音音量">
          <div className="slider-wrap">
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(draft.sound.volume * 100)}
              onChange={(e) =>
                patch((d) => ({ ...d, sound: { ...d.sound, volume: Number(e.target.value) / 100 } }))
              }
            />
            <span>{Math.round(draft.sound.volume * 100)}%</span>
          </div>
        </Row>
        <Row label="语音播报" desc="在线神经语音优先，失败自动回落本地系统语音">
          <Switch
            checked={draft.voice.enabled}
            onChange={(v) => patch((d) => ({ ...d, voice: { ...d.voice, enabled: v } }))}
          />
        </Row>
        <Row
          label="播报音色"
          desc={
            draft.voice.voice === LOCAL_VOICE.id
              ? "当前配置：本地系统语音（离线兜底）"
              : `当前配置：在线神经语音 · ${voiceLabel(draft.voice.voice).replace(
                  "（在线神经语音）",
                  "",
                )}`
          }
        >
          <select
            className="select"
            value={draft.voice.voice}
            onChange={(e) => chooseVoice(e.target.value)}
          >
            {VOICES.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </Row>
        <Row label="语速">
          <div className="slider-wrap">
            <input
              type="range"
              min={-40}
              max={40}
              step={5}
              value={draft.voice.rate}
              onChange={(e) =>
                patch((d) => ({ ...d, voice: { ...d.voice, rate: Number(e.target.value) } }))
              }
            />
            <span>{draft.voice.rate > 0 ? `+${draft.voice.rate}` : draft.voice.rate}%</span>
          </div>
        </Row>
        <Row label="试听播报">
          <button className="test-btn" onClick={() => void testVoice()} disabled={testing}>
            {testing ? "正在播放…" : "让团子说一句"}
          </button>
        </Row>
        {voiceNote && <p className="form-note">{voiceNote}</p>}
      </section>

      <section className="card settings-card">
        <h3 className="section-title">语音对话</h3>
        <p className="form-note">
          按住 <strong>Ctrl + ~</strong>（数字 1 左边、Tab 上方的波浪键）说话，松开后 Lepi 会回应。短按不会触发。这个组合不撞输入法，中文/英文状态都能用；若仍无效，用下方按钮测试：点一下开始录音，再点一下结束。
        </p>
        <Row
          label="本地 ComfyUI 地址（可选）"
          desc="仅用于本地语音识别/合成兜底；留空则只用线上服务，不会等待本地连接。填写后请点「测试连接」确认可用。"
        >
          <div className="comfy-row">
            <input
              className="text-input"
              type="text"
              placeholder="http://127.0.0.1:7861"
              value={draft.voiceChat?.comfyUrl ?? ""}
              onChange={(e) => {
                const vc = { ...(draft.voiceChat as NonNullable<Settings["voiceChat"]>), comfyUrl: e.target.value };
                patch((d) => ({ ...d, voiceChat: vc }));
              }}
              onBlur={() => {
                if (draft.voiceChat) void settingsApi.saveVoiceChat(draft.voiceChat).catch((e) => setError(`地址保存失败：${String(e)}`));
              }}
            />
            <button className="test-btn" onClick={() => void testComfy()} disabled={comfyTesting}>
              {comfyTesting ? "测试中…" : "测试连接"}
            </button>
          </div>
        </Row>
        {(comfyNote || !(draft.voiceChat?.comfyUrl ?? "").trim()) && (
          <p className="form-note">
            {comfyNote ||
              "未配置本地地址也能用：在下方「屏幕取词翻译」里填写大模型 API Key 即可走线上识别与对话；语音合成默认走在线 Edge TTS。"}
          </p>
        )}
        <Row label="录音测试" desc="绕开快捷键，直接测麦克风→识别→对话→播报全链路；按钮点一下开始、再点一下结束。">
          <button
            className={`test-btn ${voiceChatPhase?.phase === "recording" ? "is-recording" : ""}`}
            onClick={() => void toggleVoiceRecord()}
          >
            {voiceChatPhase?.phase === "recording"
              ? "● 正在录音，点此结束"
              : voiceRecTesting
                ? "处理中…"
                : "点此开始录音"}
          </button>
        </Row>
        <Row label="启用语音对话" desc="开启后全局监听 Ctrl+~；关闭则完全不响应快捷键。">
          <Switch
            checked={draft.voiceChat?.enabled ?? false}
            onChange={(v) => {
              patch((d) => ({ ...d, voiceChat: { ...d.voiceChat, enabled: v } }));
              void settingsApi.voiceChatSetEnabled(v).catch((e) => setError(`语音对话开关失败：${String(e)}`));
            }}
          />
        </Row>
        <Row label="回复风格" desc="陪伴=温馨共情；聊天=简洁不废话；专家=专业领域口吻。可随时切换，桌宠右键菜单也能快速切。">
          <div className="style-switcher">
            {([
              ["companion", "陪伴"],
              ["concise", "聊天"],
              ["expert", "专家"],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                className={`style-chip ${draft.voiceChat?.style === id ? "active" : ""}`}
                onClick={() => {
                  patch((d) => ({ ...d, voiceChat: { ...d.voiceChat, style: id } }));
                  void settingsApi.voiceChatSetStyle(id).catch((e) => setError(`风格切换失败：${String(e)}`));
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </Row>
        {draft.voiceChat?.style === "expert" && (
          <Row label="专家领域" desc="告诉 Lepi 你希望它擅长什么领域，回复会围绕这个领域展开。">
            <input
              className="text-input"
              value={draft.voiceChat.expertDomain}
              placeholder="例如：AI 产品、股票投资、法律"
              onChange={(e) => patch((d) => ({ ...d, voiceChat: { ...d.voiceChat, expertDomain: e.target.value } }))}
            />
          </Row>
        )}
        <Row label="语音合成优先" desc="线上 Edge TTS 更快；本地 Qwen3TTS 支持自定义音色，但首次加载约 10 秒。线上失败时自动回落到本地。">
          <Switch
            checked={draft.voiceChat?.ttsOnlineFirst ?? true}
            onChange={(v) => patch((d) => ({ ...d, voiceChat: { ...d.voiceChat, ttsOnlineFirst: v } }))}
          />
        </Row>
        {draft.voiceChat && !draft.voiceChat.ttsOnlineFirst && (
          <div className="voice-design-box">
            <p className="form-note">本地音色描述（VoiceDesign 的 instruct，用一句话描述音色）：</p>
            <label className="field-label">陪伴</label>
            <input
              className="text-input"
              value={draft.voiceChat.voiceCompanion}
              onChange={(e) => patch((d) => ({ ...d, voiceChat: { ...d.voiceChat, voiceCompanion: e.target.value } }))}
            />
            <label className="field-label">聊天</label>
            <input
              className="text-input"
              value={draft.voiceChat.voiceConcise}
              onChange={(e) => patch((d) => ({ ...d, voiceChat: { ...d.voiceChat, voiceConcise: e.target.value } }))}
            />
            <label className="field-label">专家</label>
            <input
              className="text-input"
              value={draft.voiceChat.voiceExpert}
              onChange={(e) => patch((d) => ({ ...d, voiceChat: { ...d.voiceChat, voiceExpert: e.target.value } }))}
            />
          </div>
        )}
        {voiceChatPhase && (
          <p className="form-note">
            {voiceChatPhase.phase === "recording" && "🔴 正在聆听…"}
            {voiceChatPhase.phase === "recognizing" && "⏳ 识别中…"}
            {voiceChatPhase.phase === "stt" && "⏳ 正在听…"}
            {voiceChatPhase.phase === "think" && `💭 你说：${voiceChatPhase.text}`}
            {voiceChatPhase.phase === "speak" && `💬 Lepi：${voiceChatPhase.text}`}
            {voiceChatPhase.phase === "error" && `⚠️ ${voiceChatPhase.text}`}
            {voiceChatPhase.phase === "disabled" && `⚠️ ${voiceChatPhase.text}`}
            {voiceChatPhase.phase === "done" && "✓ 完成"}
          </p>
        )}
      </section>

      <section className="card settings-card">
        <h3 className="section-title">屏幕取词翻译</h3>
        <Row label="启用划词翻译" desc="用鼠标选中一段英文（拖选或双击），自动复制并翻译成中文朗读；右键菜单里也能一键开关，两处状态实时同步。">
          <Switch
            checked={draft.translate.enabled}
            onChange={(v) => {
              const t = { ...draft.translate, enabled: v };
              patch((d) => ({ ...d, translate: t }));
              void settingsApi
                .saveTranslate(t)
                .then(() => {
                  if (v && !t.apiKey.trim()) {
                    setTranslateNote("⚠️ 已开启，但还没填 API Key，翻译会失败");
                  }
                })
                .catch((e) => setTranslateNote(`❌ 保存失败：${String(e)}`));
            }}
          />
        </Row>
        <Row label="翻译接口地址" desc="OpenAI 兼容接口，结尾自动拼接 /chat/completions">
          <input
            className="input"
            type="text"
            placeholder="https://api.deepseek.com/v1"
            value={draft.translate.endpoint}
            onChange={(e) => {
              const t = { ...draft.translate, endpoint: e.target.value };
              patch((d) => ({ ...d, translate: t }));
            }}
            onBlur={() => void settingsApi.saveTranslate(draft.translate).catch(() => {})}
          />
        </Row>
        <Row label="模型名">
          <input
            className="input"
            type="text"
            placeholder="qwen3.8-flash"
            value={draft.translate.model}
            onChange={(e) =>
              patch((d) => ({ ...d, translate: { ...d.translate, model: e.target.value } }))
            }
            onBlur={() => void settingsApi.saveTranslate(draft.translate).catch(() => {})}
          />
        </Row>
        <Row label="API Key" desc="只存本地配置文件，不会上传到服务器">
          <input
            className="input"
            type="password"
            placeholder="sk-..."
            value={draft.translate.apiKey}
            onChange={(e) =>
              patch((d) => ({ ...d, translate: { ...d.translate, apiKey: e.target.value } }))
            }
            onBlur={() => void settingsApi.saveTranslate(draft.translate).catch(() => {})}
          />
        </Row>
        <Row label="测试">
          <button
            className="test-btn"
            disabled={translateTesting}
            onClick={async () => {
              setTranslateTesting(true);
              setError("");
              setTranslateNote("⏳ 正在翻译…");
              try {
                await settingsApi.saveTranslate(draft.translate);
                const zh = await uiApi.translateTest(
                  "Hello! I'm Lepi, your focused-timer companion. Let's get productive together.",
                );
                setTranslateNote(`✅ 测试译文：${zh.slice(0, 80)}${zh.length > 80 ? "…" : ""}`);
              } catch (e) {
                setTranslateNote(`❌ 测试失败：${String(e)}`);
                setError(`翻译失败：${String(e)}`);
              } finally {
                setTranslateTesting(false);
              }
            }}
          >
            {translateTesting ? "翻译中…" : "翻译并朗读一段测试文本"}
          </button>
        </Row>
        {translateNote && <p className="form-note">{translateNote}</p>}
      </section>

      <section className="card settings-card">
        <h3 className="section-title">桌宠外观</h3>
        <Row label="桌宠形象" desc="位图形象为整图动效，原团子猫为分层动效">
          <select
            className="select"
            value={draft.pet.skin}
            onChange={(e) =>
              patch((d) => ({
                ...d,
                pet: { ...d.pet, skin: e.target.value as Settings["pet"]["skin"] },
              }))
            }
          >
            <option value="lepi">Lepi 小狗 · 新形象</option>
            <option value="mochi">团子猫 · 原版</option>
          </select>
        </Row>
        <Row label="桌宠大小">
          <div className="slider-wrap">
            <input
              type="range"
              min={70}
              max={130}
              step={5}
              value={Math.round(draft.pet.scale * 100)}
              onChange={(e) =>
                patch((d) => ({ ...d, pet: { ...d.pet, scale: Number(e.target.value) / 100 } }))
              }
            />
            <span>{Math.round(draft.pet.scale * 100)}%</span>
          </div>
        </Row>
        <Row label="不透明度">
          <div className="slider-wrap">
            <input
              type="range"
              min={50}
              max={100}
              step={5}
              value={Math.round(draft.pet.opacity * 100)}
              onChange={(e) =>
                patch((d) => ({ ...d, pet: { ...d.pet, opacity: Number(e.target.value) / 100 } }))
              }
            />
            <span>{Math.round(draft.pet.opacity * 100)}%</span>
          </div>
        </Row>
        <Row label="始终置顶" desc="桌宠保持在其它窗口之上">
          <Switch
            checked={draft.behavior.alwaysOnTop}
            onChange={(v) =>
              patch((d) => ({ ...d, behavior: { ...d.behavior, alwaysOnTop: v } }))
            }
          />
        </Row>
        <Row label="开机自启" desc={autostart === null ? "当前环境不可用" : "登录后自动启动团子"}>
          <Switch
            checked={autostart ?? false}
            onChange={(v) => void toggleAutostart(v)}
          />
        </Row>
      </section>

      <section className="card settings-card">
        <h3 className="section-title">快捷启动</h3>
        <p className="shortcut-tip">
          桌宠齿轮会弹出这些程序。填 exe 完整路径，或 .lnk 快捷方式路径；最多 8 个，保存后生效。
        </p>
        <div className="shortcut-list">
          {draft.shortcuts.map((sc, i) => (
            <div className="shortcut-row" key={i}>
              <input
                className="text-input sc-name"
                placeholder="名称"
                value={sc.name}
                onChange={(e) =>
                  patch((d) => {
                    d.shortcuts[i] = { ...d.shortcuts[i], name: e.target.value };
                    return d;
                  })
                }
              />
              <input
                className="text-input sc-path"
                placeholder="C:\\Program Files\\...\\app.exe"
                value={sc.path}
                onChange={(e) =>
                  patch((d) => {
                    d.shortcuts[i] = { ...d.shortcuts[i], path: e.target.value };
                    return d;
                  })
                }
              />
              <button
                className="icon-btn"
                title="移除"
                onClick={() =>
                  patch((d) => {
                    d.shortcuts.splice(i, 1);
                    return d;
                  })
                }
              >
                <CloseIcon />
              </button>
            </div>
          ))}
          {draft.shortcuts.length < 8 && (
            <button
              className="test-btn"
              onClick={() =>
                patch((d) => {
                  d.shortcuts.push({ name: "", path: "" });
                  return d;
                })
              }
            >
              ＋ 添加快捷方式
            </button>
          )}
        </div>
      </section>

      <section className="card settings-card">
        <h3 className="section-title">关于</h3>
        <Row label="产品" desc="桌面宠物番茄钟">
          <span className="about-value">团子番茄</span>
        </Row>
        <Row label="版本">
          <span className="about-value">v{version || "0.2.0"}</span>
        </Row>
        <Row label="作者">
          <span className="about-value about-author">乐皮ai 出品</span>
        </Row>
        <Row label="更多信息">
          <button className="test-btn" onClick={() => void uiApi.about()}>
            关于团子番茄
          </button>
        </Row>
      </section>

      {error && <p className="form-error">{error}</p>}

      <div className="settings-actions">
        <button className="save-btn" onClick={() => void save()} disabled={saving || !dirty}>
          {saved ? <CheckIcon /> : null}
          {saved ? "已保存" : saving ? "保存中…" : "保存设置"}
        </button>
        <span className="settings-hint">设置会立即应用到正在进行的阶段之外</span>
      </div>
    </div>
  );
}
