# 逆轨 COUNTERORBIT

绕着一颗星球飞行的单键街机：按一个键反转方向，在三条轨道之间闪转，收集星屑、躲开雷区。
三幕十五关，每关三档速度（1 / 2 / 3 星），通关后解锁无尽深渊。

- 引擎：Electron（Chromium）+ Canvas 2D + WebAudio，**零第三方运行时依赖**
- 美术与音频：**全部程序化生成**，项目里没有任何图片或音频文件
- 规模：约 3500 行代码，单人、桌面端、单关 20–60 秒

![标题画面](shots/01-title.png)
![选关](shots/02-levels.png)
![对局](shots/08-pulsar-3.png)

## 快速开始

```bash
npm install        # 安装 Electron 与 electron-builder
npm start          # 启动游戏
```

其他命令：

| 命令 | 作用 |
| --- | --- |
| `npm run smoke` | 无界面跑逻辑层：15 关 × 3 档 × 3 档 AI，检查无软锁 / 无 NaN / 难度梯度，并输出通关率表 |
| `npm run e2e` | 用真实主进程启动，自检窗口、选关、键盘、暂停、存档 IPC |
| `npm run shot` | 自动摆出 11 个画面并截图到 `shots/`（验收画面、生成商店截图） |
| `npm run pack` | 打包成免安装目录 `release/win-unpacked/` |
| `npm run dist` | 打包成 Windows 安装包 + 便携 zip |

> **国内网络**：Electron 与打包工具的二进制默认从 GitHub 下载，慢或失败时用镜像：
> ```bash
> set ELECTRON_MIRROR=https://cdn.npmmirror.com/binaries/electron/
> set ELECTRON_BUILDER_BINARIES_MIRROR=https://cdn.npmmirror.com/binaries/electron-builder-binaries/
> npm install && npm run dist
> ```
> 如果 `npm install` 时 Electron 二进制没下下来（报 "Electron failed to install correctly"），补一句：
> `node node_modules/electron/install.js`

## 操作

| 动作 | 键鼠 | 手柄 |
| --- | --- | --- |
| 逆轨（立刻反向） | 空格 / J / 鼠标左键 | A |
| 跃迁到外圈 | A / ← | 十字键左·上 / 左摇杆 |
| 跃迁到内圈 | D / → | 十字键右·下 / 左摇杆 |
| 过载（能量满时） | Shift / K / 鼠标右键 | X / RB / RT |
| 暂停 | Esc / P | Start |
| 全屏 | F11 | — |

菜单：方向键（或手柄十字键 / 摇杆）选择、回车（或 A）确认、Esc（或 B / Start）返回。
选关界面：`↑↓` 选关、`←→` 选速度档、`Q / E` 换幕、回车开始，也可以双击关卡直接开打。窗口失焦会自动暂停。

## 玩法

- **过关**：每关收集够指定数量的**星屑**即过关；护盾（3 点）归零则失败，可以立刻重试。
- **星级**：每关有 慢 / 中 / 快 三档速度，对应 1 / 2 / 3 星。速度越快得分倍率越高（×1 / ×1.5 / ×2），**用最快档通关即得三星**。选关时会自动选中「下一颗还没拿到的星」。
- **解锁**：过一关解锁下一关；通关全部十五关解锁无尽深渊。
- **连击倍率**：连续拾取从 ×1 叠到 ×5，3.2 秒断档清零。
- **过载**：星屑与擦弹会充能，能量满后主动启动 6 秒——得分翻倍、磁吸星屑、撞碎障碍。
- **擦弹**：贴着雷换轨有额外加分和充能。
- **内圈更快**：越靠内角速度越高，星屑更近，雷也更密。

### 章节

| 幕 | 名称 | 关卡 | 新机制 |
| --- | --- | --- | --- |
| 01 | 近地轨道 | 启程 · 转向 · 游走 · 扇区 · 收官 | 静止雷 → 游走雷 → 脉冲扇区 |
| 02 | 碎石带 | 落石 · 穿行 · 夹缝 · 密集 · 风暴 | 陨石（沿虚线砸向星球） |
| 03 | 脉冲星域 | 光束 · 交叠 · 双扫 · 共振 · 奇点 | 扫荡光束（盖住两条轨道缓慢旋转） |
| ∞ | 无尽深渊 | 波次不断叠加 | 全部机制混编 |

每幕有自己的视觉主题（星球与星空配色），选关时中间就是当前幕的星图。

## 项目结构

```
counterorbit/
├─ app/                  Electron 主进程
│  ├─ main.js            窗口、全屏、存档文件、可选 Steamworks
│  └─ preload.js         暴露给渲染进程的最小接口（contextBridge）
├─ src/                  渲染进程（纯前端，无框架）
│  ├─ index.html         页面骨架与菜单 DOM
│  ├─ styles.css         界面样式
│  └─ game/
│     ├─ config.js       数值、速度档位、章节与关卡表（改平衡只改这里）
│     ├─ sim.js          逻辑模拟层：纯数据、无 DOM 依赖
│     ├─ bot.js          自动驾驶（标题演示 + 测试用）
│     ├─ render.js       Canvas 渲染、章节主题、视觉反馈
│     ├─ audio.js        WebAudio 合成的音效与配乐
│     ├─ input.js        键鼠 / 手柄 → 动作
│     ├─ ui.js           菜单、选关、结算
│     └─ main.js         状态机、主循环、存档、成就
├─ tools/
│  ├─ smoke.js           逻辑层冒烟测试
│  ├─ e2e.js             端到端自检
│  ├─ shot.js            自动截图
│  └─ make-icon.js       程序化生成 build/icon.ico / icon.png
├─ steam/                Steam 上架材料（商店页文案、接入说明）
├─ build/                图标（由 npm run icon 生成）
└─ shots/                截图（由 npm run shot 生成）
```

分层原则：**模拟层不碰 DOM，渲染层不改状态**。输入只走 `sim.reverse() / sim.hop() / sim.overdrive()`，
渲染与音频只读状态并消费 `sim.events`。所以逻辑层能在 Node 里直接跑（`npm run smoke`），
AI 演示与玩家走的是同一条输入通道。

## 平衡与数值

所有数值在 `src/game/config.js`：`CO.CFG`（判定半径、连击、护盾、基础角速度）、`CO.TIERS`（三档速度的倍率）、
`CO.CHAPTERS`（每关的目标数与障碍数量）。改完跑 `npm run smoke`，它会用三档 AI 给出参考：

| AI 档位 | 模拟的玩家 | 全关平均通关率（慢 / 中 / 快） |
| --- | --- | --- |
| 高手 | 0.1 秒决策、不走神 | 约 97% / 95% / 97% |
| 普通 | 0.3 秒决策、20% 走神、15% 手滑 | 约 75% / 77% / 73% |
| 新手 | 0.45 秒决策、35% 走神、30% 手滑 | 约 37% / 33% / 28% |

难度主要由关卡设计决定（第一章几乎都能过，第三章普通 AI 约五五开）；速度档主要影响手感与得分。
冒烟测试同时检查：每局都会结束（无软锁）、数值无 NaN、障碍与星屑数量不失控、水平梯度成立、档位越高得分越高。

## 存档

- 位置：`%APPDATA%/CounterOrbit/save.json`（Electron 的 userData），同时写一份 localStorage 作备份。
- 内容：每关的星级与最高分、无尽模式纪录、成就、设置（音量、震动、闪光、减少动效）。
- 旧版（波次制）存档会在启动时自动合并进来，不会丢。
- 设置里可以「重置存档」。Steam 云接入方式见 `steam/README.md`。

## 打包产物

`npm run dist` 会产出：

- `release/CounterOrbit-1.1.0-x64.exe`：NSIS 安装包（约 120 MB）
- `release/CounterOrbit-1.1.0-x64.zip`：便携包（约 150 MB）
- `release/win-unpacked/`：免安装目录（约 360 MB）——**上传 Steam 用这个**

未配置代码签名：Windows 首次运行会弹 SmartScreen 提示，选「更多信息 → 仍要运行」即可；
上架 Steam 后玩家从 Steam 启动，不受签名影响。

## 自己分发与更新（不走 Steam）

更新源用 **GitHub Releases**：把 `latest.json` 作为 release 资产上传，游戏读它判断有没有新版。

### 发版步骤

1. 改 `package.json` 的 `version`（例如 `1.2.0`），跑 `npm run dist` 产出 `release/CounterOrbit-1.2.0-x64.exe`。
2. 在 GitHub 上打 tag `v1.2.0` 并创建 Release，上传两个资产：
   - `CounterOrbit-1.2.0-x64.exe`
   - `latest.json`：
     ```json
     {
       "version": "1.2.0",
       "url": "https://github.com/llh1030/counterorbit/releases/download/v1.2.0/CounterOrbit-1.2.0-x64.exe",
       "notes": "这一版修了什么"
     }
     ```
3. `latest.json` 里的 `version` 必须与 `package.json` 一致（前者决定安装包文件名）。

### 启用更新检查

把 `app/main.js` 里的 `UPDATE_FEED` 填成下面这个**固定地址**（之后每次发版都不用改）：

```js
const UPDATE_FEED = process.env.CO_UPDATE_FEED ||
  'https://github.com/llh1030/counterorbit/releases/latest/download/latest.json';
```

改完重新 `npm run dist`。本地测试不用改代码，直接用环境变量覆盖：

```bash
set CO_UPDATE_FEED=https://github.com/llh1030/counterorbit/releases/latest/download/latest.json
npm start
```

> **⚠️ 不要用 `raw.githubusercontent.com` 放 `latest.json`。** 实测（Electron 45.8.2）该域名在部分网络下直连失败：curl 返回 HTTP 000，Electron 的 `net.request` 15 秒超时。而 `github.com/…/releases/latest/download/…` 会自动跟随重定向、稳定返回 200，带 `?t=` 缓存破坏参数也正常。release 上没有这个资产时返回 404，游戏会走「检查失败」分支，不会崩。

之后：游戏启动两秒后静默检查一次，发现更新的版本就弹「发现新版本」面板（下载 / 稍后）；点下载会用系统浏览器打开链接，玩家覆盖安装即可，存档在 `%APPDATA%/CounterOrbit` 不受影响。设置里还有「检查更新」按钮。`UPDATE_FEED` 留空时整个功能关闭（按钮隐藏）。

未签名的安装包，玩家下载后 Windows 会弹 SmartScreen 提示；更新检查本身不校验签名（它只读一个 JSON、打开一个 https 链接）。想要 electron-updater 那种静默自动更新，需要代码签名证书。

## 已知限制

- 只有简体中文一种语言。
- 手柄按标准映射实现（含菜单导航），未做实机测试；Steam 后台勾「完全支持控制器」前建议先实测。
- Steam 成就 / 覆盖层需要在拿到 AppID 后接入 `steamworks.js`（代码里已留好接口，未接入前静默降级）。
- 字体使用系统字体（Bahnschrift / 微软雅黑 / 宋体），未内嵌字体文件。

## 许可

MIT
