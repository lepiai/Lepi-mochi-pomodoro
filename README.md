# 团子番茄 · 桌面宠物番茄钟

> 乐皮ai 出品 · v0.2.0

Tauri v2 + React + TypeScript 实现的 Windows 桌面宠物番茄钟：一只透明无边框、始终置顶的团子猫，陪你专注、提醒你休息，并把每天的番茄记在本机 SQLite。

## 直接运行（推荐）

已构建好的可执行文件：

```
src-tauri\target\release\mochi-pomodoro.exe
```

安装包（MSI，x64）：

```
src-tauri\target\release\bundle\msi\Mochi Pomodoro_0.2.0_x64_en-US.msi
```

> 安装包的「发布者 / 制造商」为 `乐皮ai`，版权为 `Copyright © 2026 乐皮ai 出品`。

> NSIS 版安装包未产出：打包时需从 GitHub 下载 `nsis-3.13.zip`，本机网络超时；已改用本机缓存的 WiX 工具成功打出 MSI。MSI 安装流程本身尚未实测。

双击即可启动，无需 Node/Rust 环境（需要系统有 WebView2 运行时，Win10/11 一般自带）。

- 桌宠会停靠在主屏右下角；托盘图标默认收在任务栏 `^` 溢出区。
- 托盘左键打开控制面板，右键菜单可显示/隐藏桌宠、开始/暂停、「关于团子番茄」、退出。
- 「关于」有三处入口：托盘右键菜单、设置页底部「关于」卡片（含版本与作者）、以及关于弹窗本身。
- 退出请用托盘「退出」；关闭面板只是隐藏。

## 启动与打包（开发）

前置：Node 18+、Rust stable（MSVC 工具链）、WebView2 运行时。

```powershell
npm install
npm run tauri dev      # 开发：自动起前端 dev server(1420) 并启动应用
npm run build          # 只构建前端到 dist/
npm run tauri build -- --no-bundle   # 只产出 release exe（最快，已验证）
npm run tauri build                  # release exe（默认 NSIS 打包，需联网下载工具）
npm run tauri build -- --bundles msi # 用本机缓存的 WiX 打 MSI（本机实测可用）
```

> debug 版通过 `http://localhost:1420` 加载页面，**必须**由 `tauri dev` 启动；直接双击 `target\debug\mochi-pomodoro.exe` 会白屏。release 版内嵌前端资源，不受影响。
>
> 本机访问 crates.io 受限，`.cargo/config.toml` 已切到 rsproxy 稀疏镜像；命令建议带 `$env:NO_PROXY="*"`。从受限 shell 启动 exe 需用 WMI/计划任务脱离进程树，否则会被回收。

## 已验证（本机 release 实测）

- 构建：前端 `npm run build` 通过；`cargo check --all-targets` 通过；`cargo test --lib` 18 项全过；vendor 的 `kothok-edge-tts` 62 项单测全过（含 v2 签名固定向量）；
- 启动：release exe 正常启动；连续两次启动不崩，第二次只唤出已有窗口（单实例）；
- 窗口：桌宠透明无边框置顶、桌面背景可见、不占任务栏；面板四页签正常渲染；
- 托盘：图标存在、右键菜单弹出、左键打开面板；
- 计时：1 分钟专注自然完成后自动切短休，统计 +1 番茄/+1 分钟，当前任务已完成番茄 +1；
- 交互：拖动生效并记忆位置；单击摸头姿态与气泡；双击随机台词；
- 点击穿透：角色区域可点击（无 `WS_EX_TRANSPARENT`），移出后恢复穿透；
- 语音（2026-11-04 复测，在线可用）：试听返回 `online:zh-CN-XiaoyiNeural`（10.5s）；1 分钟专注自然走完，`voice.log` 记录 `engine=online:zh-CN-XiaoyiNeural`、`mp3=24336B`、`用时=5909ms`；
- 在线合成探针 `cargo run --example voice_probe`：拿到 22320 字节、3.72 秒（24kHz 单声道）MP3 并播放完成；提示音、本地系统语音链路同样通过；
- 降级验证：把音色临时设为不存在的 `zh-CN-NoSuchNeural`，`voice.log` 记录在线失败（`no audio received`）→ `engine=local:zh:Microsoft Huihui Desktop`，试听返回 `local:...`；
- 根因修复：Edge TTS 服务端鉴权已从 `Sec-MS-GEC` v1 升级为 v2（`<CS64>-<SHA256>`，`Sec-MS-GEC-Version: 2-...`），上游 `kothok-edge-tts 0.2.10` 只实现 v1，故稳定 403。已 vendor 到 `src-tauri/vendor/kothok-edge-tts` 并移植官方 v2 算法，`[patch.crates-io]` 指向本地；手工握手实测 v1=403、v2=101。

## 未验证 / 已知限制

- 语音、提示音在真实音箱上的可听效果未人工听音（链路已走到播放完成）；
- 真正断网时的在线失败耗时未实测（本次用无效音色模拟失败验证回退；403 场景修复前实测约 3–5 秒）；系统无中文语音包时的发音质量未验证；
- 设置项未逐项实测（时长已实测；音量、音色、语速、大小、透明度、置顶、开机自启未逐项）；
- 开机自启未在真实登录场景验证；
- 托盘菜单「显示/隐藏桌宠」「开始/暂停计时」「退出」未逐项点击验证；
- 安装包：MSI 已生成，但未实际安装验证；NSIS 版因下载 `nsis-3.13.zip` 超时失败；
- 仅 Windows；语音默认在线神经语音（晓晓 / 晓伊 / 云希 / 云健），失败自动回落 Windows 本地系统语音（离线可出声）；
- 音色下拉可选「本地系统语音 · 离线兜底」，选中后完全不访问网络；在线失败后 180 秒冷却，期间直接走本地语音；
- 点击穿透为 120ms 轮询，进入角色区域最多约 0.12s 延迟；拖动结束约 1s 后恢复探测；
- 跳过/重置的阶段不计入统计、不播提醒；「提示音」「语音」都关时阶段结束无任何提醒；
- 任务不支持编辑标题/预计番茄数；历史只展示最近 7 天；
- 托盘「开始/暂停计时」文案固定，不随状态变化；
- 未做代码签名，首次运行可能触发 SmartScreen。

## 数据位置

| 内容 | 路径 |
| --- | --- |
| 任务与番茄记录 | `%APPDATA%\com.local.mochi-pomodoro\mochi.db` |
| 设置 / 窗口位置 / 当前任务 | `%APPDATA%\com.local.mochi-pomodoro\settings.json` |
| 语音链路日志 | `%APPDATA%\com.local.mochi-pomodoro\voice.log` |
| WebView2 缓存（独立目录） | `%LOCALAPPDATA%\MochiPomodoro\WebView2` |

备份：退出后复制 `%APPDATA%\com.local.mochi-pomodoro` 整个目录。清除：退出后删除该目录（或仅删 `mochi.db` 清空统计）。

## 工程结构

```
src/                  React 前端（pet 桌宠窗口 / panel 控制面板，Vite 多入口）
  components/pet/     MochiPet(SVG 角色)、PetWindow(拖动/单双击/气泡)
  components/panel/   Timer / Tasks / Stats / Settings 四个页签
src-tauri/src/
  timer.rs            计时引擎（阶段推进、长休息规则、快照）
  db.rs               SQLite（tasks / sessions）
  settings.rs         设置与窗口位置持久化
  announce/           本地话术库 + 本地合成提示音 + Edge TTS
  lib.rs              双窗口、托盘、秒针、点击穿透、单实例
  commands.rs         窗口/应用级命令（规避宏名冲突）
```
