# 团子番茄 · Mochi Pomodoro

一只常驻 Windows 桌面的透明团子猫，替你看住番茄钟的节奏：该专注时陪你倒计时，该休息时提醒你起身，并把每天的番茄记在本机。

桌面宠物 + 番茄钟二合一，用 **Tauri v2 + React 19 + TypeScript + Rust** 实现，仅支持 Windows 10 / 11。

> 作者 / 品牌：**乐皮ai**（署名：乐皮ai 出品）· 版本 0.2.0 · 许可证 MIT

## 功能

- **桌宠**：手绘 SVG 团子猫 + 待机随机动作（扶帽檐 / 叉腰 / 伸懒腰 / 打哈欠），透明无边框、始终置顶、不进任务栏；呼吸 / 眨眼 / 摆尾闲置动画，单击摸头、双击换台词、拖动记忆位置；右键唤出环形菜单。
- **番茄计时**：专注 / 短休息 / 长休息自动流转，每 N 个番茄进入长休息；开始、暂停、继续、重置、跳过；计时在 Rust 后端，关掉面板也照常走。
- **阶段提醒**：气泡台词 + 本地合成提示音 + 语音播报（默认在线神经语音，失败自动回落 Windows 本地系统语音，离线也能出声）。
- **语音对话**：全局快捷键 **Ctrl + ~** 长按说话，松开后桌宠用语音回答（录音时有在听动画反馈）；三种回复风格（陪伴 / 简洁 / 专家）可切换；识别与合成均支持「在线优先 + 本地服务兜底」。可语音查询当前任务与番茄进度（只读）。需自行配置大模型的 API Key；本地 ComfyUI 地址为**可选**，在设置面板填写，程序不内置任何固定 IP。
- **划词翻译**：全局划词自动翻译并播报；纯中文不调用大模型直接播报。
- **任务清单**：标题 + 预计番茄数，切换当前任务、完成状态、删除；番茄自然完成时自动累加到当前任务。
- **本地统计**：今日番茄数 / 专注分钟数、最近 7 天柱状图、连续天数；数据存本机 SQLite，不联网、不需要账号。
- **系统托盘**：左键打开面板，右键显示/隐藏桌宠、开始/暂停、复位位置、关于、退出。
- **设置**：时长、长休息间隔、自动开始、提示音与音量、语音与音色 / 语速、桌宠大小与透明度、置顶、开机自启、语音对话配置。
- **关于弹窗**：托盘、设置页、独立弹窗三处入口，显示版本与作者。

  演示：
  

https://github.com/user-attachments/assets/93e49215-bf79-4c9b-9ff5-5e89d0a7abd1





## 技术栈

| 层 | 选型 |
| --- | --- |
| 桌面框架 | Tauri v2（Rust） |
| 前端 | React 19 + TypeScript 5.8 + Vite 7（三入口：桌宠 / 面板 / 关于） |
| 状态管理 | Zustand 5 |
| 后端 | Rust（计时引擎、SQLite、设置持久化、托盘、点击穿透、单实例） |
| 存储 | rusqlite（SQLite） + JSON 设置文件 |
| 语音播报 | Edge Read Aloud 在线神经语音（vendor 的 `kothok-edge-tts`）+ Windows SAPI 本地兜底 |
| 语音对话 | 全局键盘钩子 + cpal 录音 + Whisper(SLT) / Qwen3-TTS（本地 ComfyUI，地址可选且由用户填写）+ OpenAI 兼容大模型 API |

## 下载安装（无需编译）

不想从源码构建的话，直接去 [Releases 页面](https://github.com/lepiai/Lepi-mochi-pomodoro/releases) 下载最新版本：

- **安装包**：文件名以 `_setup.exe` 结尾（如 `Mochi.Pomodoro_0.2.0_x64-setup.exe`，NSIS 构建），双击安装即可（推荐）。
- **免安装版**：`Mochi-Pomodoro-v0.2.0-x64.exe`，下载后双击运行，不写注册表、不留安装目录，方便随身体验。
- 两者都**仅支持 Windows 10 / 11（x64）**；核心功能（桌宠、番茄钟、任务、统计、语音播报）开箱即用、离线可玩。
- 首次运行若被 SmartScreen 拦截，选择「更多信息 → 仍要运行」（程序未做代码签名）。
- 语音对话、在线识别/合成需要在设置里自行填写大模型 API Key；不填也能用系统语音完成播报。
- 安装包由 GitHub Actions 在云端构建并发布；免安装 exe 为本地 release 构建产物。

## 环境要求

以下仅在你**想从源码自己构建**时才需要：

- **Windows 10 / 11（x64）**
- **Node.js 20.19+ 或 22.12+**（Vite 7 的最低要求，推荐 22 LTS）
- **Rust stable**（MSVC 工具链，`rustup default stable-x86_64-pc-windows-msvc`）
- **Visual Studio Build Tools**，勾选「使用 C++ 的桌面开发」（含 Windows SDK）
- **WebView2 运行时**：Win11 自带；Win10 若缺失请安装 Evergreen Runtime
- 打 MSI 时需要联网让 Tauri 首次下载 WiX v3 工具链（本仓库已配置 `zh-CN` 语言）

## 从源码构建

```powershell
# 1. 安装前端依赖（package-lock.json 已锁定版本）
npm ci

# 2. 开发模式：自动启动 Vite(1420) 并打开应用
npm run tauri dev

# 3. 只产出 release exe（最快，不打包安装器）
#    产物：src-tauri/target/release/mochi-pomodoro.exe
npm run tauri build -- --no-bundle

# 4. 产出 MSI 安装包
#    产物：src-tauri/target/release/bundle/msi/Mochi Pomodoro_0.2.0_x64_zh-CN.msi
npm run tauri build -- --bundles msi
```

说明：

- `src-tauri/tauri.conf.json` 默认 `bundle.targets = ["nsis"]`；NSIS 首次打包需要联网下载 `nsis-3.13.zip`，网络受限时请用上面的 `--bundles msi`。
- debug 版通过 `http://localhost:1420` 加载页面，**必须**由 `npm run tauri dev` 启动；直接双击 `target/debug/mochi-pomodoro.exe` 会白屏。release 版内嵌前端资源，不受影响。
- 仅构建 Rust 侧检查：`cargo check --manifest-path src-tauri/Cargo.toml --all-targets`。

### 关于 `src-tauri/vendor/kothok-edge-tts`（必须保留）

`src-tauri/Cargo.toml` 中有：

```toml
[patch.crates-io]
kothok-edge-tts = { path = "vendor/kothok-edge-tts" }
```

原因：上游 `kothok-edge-tts 0.2.10` 只实现了 Edge TTS 的 **v1** 鉴权签名，而微软服务端已升级到 **v2**（`Sec-MS-GEC = <CS64>-<SHA256>` 且 `Sec-MS-GEC-Version: 2-...`），直接使用 crates.io 版本会稳定返回 **403**。本仓库把该 crate 复制到 `vendor/` 并重写了 [src/auth.rs](src-tauri/vendor/kothok-edge-tts/src/auth.rs)（v2 签名算法 + 固定测试向量），再通过上面的 patch 指向本地目录。

因此：

- **不要删除 `src-tauri/vendor/kothok-edge-tts`**，否则依赖会回落到 crates.io 版本，在线语音将 403。
- 该目录的构建产物 `target/` 与其自带的 `Cargo.lock` 未纳入仓库；需要单独跑它的单测时执行
  `cargo test --manifest-path src-tauri/vendor/kothok-edge-tts/Cargo.toml`（共 62 项，含 v2 签名固定向量）。
- 该 crate 为 MIT 许可，原版权归 Nayeem Bin Ahsan，修改处已在 `auth.rs` 中注明来源与算法说明。

### 可选：crates.io 镜像

仓库**不包含** `.cargo/config.toml`（避免强制他人使用镜像，也不含任何本地路径）。如果你的网络访问 crates.io 较慢，可在项目根目录自行创建：

```toml
[source.crates-io]
replace-with = "rsproxy-sparse"

[source.rsproxy-sparse]
registry = "sparse+https://rsproxy.cn/index/"

[net]
git-fetch-with-cli = true
```

## 运行与使用

1. 启动后团子停靠在主屏右下角，托盘图标默认收在任务栏 `^` 溢出区。
2. 托盘左键或点桌宠底部计时条打开控制面板（计时 / 任务 / 统计 / 设置）。
3. 关闭面板只是隐藏，计时继续；彻底退出请用托盘右键「退出」。
4. 托盘右键还有：显示/隐藏桌宠、开始/暂停计时、关于团子番茄。

### 语音对话的配置

- **线上链路（开箱可用）**：在「设置 → 屏幕取词翻译」里填写 OpenAI 兼容接口的 API Key（地址/模型名可按需改），语音识别、对话和划词翻译都走这个接口；语音合成默认走在线 Edge 大声朗读。
- **本地链路（可选）**：如果你有跑着 LepiWhisperSTT / Qwen3TTS 工作流的 ComfyUI，在「设置 → 语音对话 → 本地 ComfyUI 地址」填写服务地址（例如 `http://127.0.0.1:7861`），点「测试连接」确认可用。留空时程序不会尝试连接本地服务，也不会长时间等待；地址不可达会在 5 秒内报错并在面板给出提示。
- 本地地址只保存在本机 `settings.json`，仓库不内置任何固定 IP；换成别人的机器也不会指向作者的内网。

### 数据位置

| 内容 | 路径 |
| --- | --- |
| 任务与番茄记录 | `%APPDATA%\com.local.mochi-pomodoro\mochi.db` |
| 设置 / 窗口位置 / 当前任务 | `%APPDATA%\com.local.mochi-pomodoro\settings.json` |
| 语音链路日志 | `%APPDATA%\com.local.mochi-pomodoro\voice.log` |
| WebView2 缓存 | `%LOCALAPPDATA%\MochiPomodoro\WebView2` |

数据只在本机，卸载或删除上述目录即可清空。仓库中不包含任何本地数据库、设置文件或日志。

## 已知限制

- **仅 Windows**，未适配 macOS / Linux（桌宠透明窗口、点击穿透、SAPI 均为 Windows 实现）。
- **未做代码签名**：首次运行可能被 SmartScreen 拦截，选择「更多信息 → 仍要运行」。
- **在线语音依赖微软 Edge「大声朗读」接口**：该接口非公开 API，微软调整协议时可能失效；失效时会自动回落 Windows 本地语音（机械感更强），失败原因写入 `voice.log`，并进入 180 秒冷却。
- 在线语音失败且系统未安装中文语音包时，只能保留气泡与提示音。
- 任务不支持编辑标题 / 预计番茄数，只能删除后重建。
- 统计只展示最近 7 天。
- 跳过与重置的阶段不计入统计、不播提醒；「提示音」和「语音」都关闭时，阶段结束没有任何提醒。
- MSI 安装包已成功构建但未在干净机器上完整走安装流程验证；NSIS 目标未验证。
- 点击穿透为 120ms 轮询，进入角色区域最多约 0.12 秒延迟；拖动结束后约 1 秒恢复探测。

## 第三方组件与授权

以下许可证名称均来自各组件**自带的 LICENSE 文件**（不是推测）：

| 组件 | 版本 | 许可证 | 版权 |
| --- | --- | --- | --- |
| Tauri（`tauri` crate） | 2.12.5 | **Apache-2.0 OR MIT**（双许可，二选一） | 2017-Present Tauri Apps Contributors |
| `@tauri-apps/api` | 2.x | **Apache-2.0 OR MIT**（`LICENSE.spdx` 标注） | The Tauri Programme in the Commons Conservancy |
| `@tauri-apps/plugin-autostart` | 2.7.0 | **MIT OR Apache-2.0** | Tauri 贡献者 |
| React / React DOM | 19.x | **MIT** | Meta Platforms, Inc. and affiliates |
| Zustand | 5.x | **MIT** | Zustand 贡献者 |
| `kothok-edge-tts`（vendor） | 0.2.10（已修改） | **MIT** | Copyright (c) 2026 Nayeem Bin Ahsan |
| Vite | 7.x | **MIT** | Vite 贡献者 |
| TypeScript | 5.8.x | **Apache-2.0** | Microsoft Corporation |

### 兼容性结论

- 以上全部为宽松许可证（MIT / Apache-2.0），**与 MIT 兼容**，没有 GPL / AGPL 之类的传染性条款，可以整体以 MIT 发布。
- 采用 Apache-2.0 的组件（Tauri、`@tauri-apps/api`、TypeScript 等）在再分发时要求**保留其许可证与版权声明、NOTICE（如有）**。Tauri 与 `@tauri-apps/api` 均为「Apache-2.0 OR MIT」双许可，本项目按 MIT 分支使用。
- **vendor 的 `kothok-edge-tts` 是 MIT**：只需保留其版权与许可声明（`src-tauri/vendor/kothok-edge-tts/LICENSE` 已随仓库保留）。由于本项目修改了它，建议在分发时说明「该 crate 已被修改以支持 Edge TTS v2 鉴权」，仓库内已在 `auth.rs` 注明。
- 未发现任何许可证要求额外声明、广告条款或与 MIT 冲突的内容。

## 许可证

本项目以 **MIT License** 发布，© 2026 乐皮ai，全文见 [LICENSE](LICENSE)。

许可证可以按需更换：如果你希望改用 Apache-2.0、GPL-3.0 等，替换 `LICENSE` 文件并同步更新本 README 的「许可证」与「第三方组件与授权」两节即可（更换为 copyleft 许可证时，请注意与上表中 Apache-2.0 组件的兼容性）。

## 作者

- 作者 / 品牌：**乐皮ai**
- 版本：0.2.0
- 问题反馈：欢迎在 GitHub Issues 提交（附上 Windows 版本、复现步骤、`voice.log` 相关片段）

## 目录结构

```
.
├─ index.html / panel.html / about.html   # 三个窗口入口
├─ package.json / package-lock.json
├─ vite.config.ts / tsconfig*.json
├─ src/                                   # React 前端
│  ├─ components/pet/                     # 桌宠角色与交互
│  ├─ components/panel/                   # 计时 / 任务 / 统计 / 设置
│  ├─ components/about/                   # 关于弹窗
│  ├─ lib/ stores/ styles/
├─ src-tauri/
│  ├─ Cargo.toml / Cargo.lock             # 含 [patch.crates-io]
│  ├─ tauri.conf.json / capabilities/
│  ├─ icons/                              # 应用图标（桌面端）
│  ├─ examples/voice_probe.rs             # 语音链路探针
│  ├─ src/                                # 计时、SQLite、设置、播报、托盘
│  └─ vendor/kothok-edge-tts/             # 打了 v2 鉴权补丁的上游 crate（勿删）
```
