# Steam 上架指南（逆轨 COUNTERORBIT）

商店页文案在 [`store_page.md`](./store_page.md)。本文件讲三件事：接入 Steamworks、上传构建、过审清单。

## 0. 上架前要准备什么

| 项目 | 说明 |
| --- | --- |
| Steamworks 账号 | 需缴纳 100 美元（可回收），审核约 1–3 个工作日 |
| AppID | 创建应用后获得，形如 `2xxxxxx` |
| 素材 | 胶囊图 7 种尺寸 + 至少 5 张 1920×1080 截图 + 预告片（清单见 `store_page.md` 末尾） |
| 商店页文案 | 直接用 `store_page.md` |
| 构建 | `npm run dist` 产出的 `release/win-unpacked/` |

## 1. 接入 Steamworks（成就 / 覆盖层 / 云）

游戏已经留好接口：`src/game/main.js` 的 `unlock(id)` 会调用 `window.co.steam.unlock(id)`，
主进程 `app/main.js` 里 `initSteam()` 会尝试加载 `steamworks.js`——**没装、没 AppID、不在 Steam 里启动时全部静默降级，游戏照常运行**。
所以接入是「可选增强」，不接入也能先上架。

接入步骤：

1. 安装 SDK 绑定（作为运行时依赖，会被 electron-builder 自动重编译）：
   ```bash
   npm i steamworks.js
   ```
2. 在项目根目录建 `steam_appid.txt`，内容是你的 AppID（一行数字，无注释）。
   - 本地调试必须有它，否则 `steamworks.js` 初始化失败。
   - **正式上传的包不要带它**（Steam 客户端会提供 AppID；带错 AppID 反而会初始化成别的应用）。在 `package.json` 的 `build.files` 里加 `"!steam_appid.txt"`。
3. 在 Steamworks 后台「成就」页面按 `store_page.md` 的成就表创建 14 项成就，**API 名称必须与表中完全一致**（`firstReverse`、`combo20` …）。
4. 本地验证：用 Steam 客户端启动游戏（或在 Steam 里把 `release/win-unpacked/CounterOrbit.exe` 添加为非 Steam 游戏），触发成就看是否弹 Steam 通知。
5. 验证通过后 `npm run dist` 重新打包。

> 想临时关掉 Steam（方便调试）：启动前设环境变量 `CO_NO_STEAM=1`。

## 2. 上传构建（SteamPipe）

上传的是**免安装目录**，不是安装包：

```bash
npm run pack                       # 生成 release/win-unpacked/
# 或者直接用 npm run dist 产出的 win-unpacked（内容相同）
```

用 SteamCMD 首次上传需要建两个 VDF（在 Steamworks 后台「编辑 SteamPipe → 常规」里可以生成模板，替换下面的 ID）：

`app_build.vdf`
```
"appbuild"
{
  "appid"  "你的AppID"
  "desc"   "1.0.0 首发版本"
  "buildoutput" "..\output"
  "contentroot" "..\content"
  "setlive" ""
  "depots"
  {
    "你的DepotID" "depot_build.vdf"
  }
}
```

`depot_build.vdf`
```
"DepotBuild"
{
  "DepotID" "你的DepotID"
  "contentroot" "..\content"
  "FileMapping"
  {
    "LocalPath" "win-unpacked\*"
    "DepotPath" "."
    "recursive" "1"
  }
  "FileExclusion" "*.pdb"
}
```

把 `release/win-unpacked/` 整个复制到 `content/win-unpacked/`，然后：

```bash
steamcmd +login <账号> +run_app_build ..\scripts\app_build.vdf +quit
```

上传后在后台把构建设为测试分支或正式分支，填启动项：

- Windows：`CounterOrbit.exe`（无参数）
- 启动选项留空；游戏自己处理全屏（F11）与窗口缩放

## 3. Steam 云（可选）

存档文件是 `%APPDATA%/CounterOrbit/save.json`（Electron 的 `userData`）。
在后台「应用 → Steam 云」里把该目录加入 Auto-Cloud 即可，无需改代码。

## 4. 提审前自查清单

- [ ] `npm run smoke` 全绿（无软锁、无 NaN）
- [ ] `npm run e2e` 全绿（窗口、菜单、键盘、存档）
- [ ] 从 Steam 启动一次：标题 → 对局 → 结算 → 重开，流程完整
- [ ] 1920×1080 全屏（F11）与窗口缩放（960×540 起）画面正常，无错位
- [ ] 手柄实测：四个动作 + 暂停
- [ ] 成就逐个能解锁（接入后）
- [ ] 存档：关掉游戏重开，最高分还在；「重置存档」可用
- [ ] 首次运行会弹出操作说明
- [ ] 商店页：名称、简介、标签、功能说明、系统需求、截图、胶囊图齐全
- [ ] 确认上传的包里没有 `steam_appid.txt`、没有 `shots/`、`tools/`、`steam/`

## 5. 常见坑

| 现象 | 原因 / 处理 |
| --- | --- |
| 本地跑 Electron 报「Electron failed to install correctly」 | 二进制没下下来，用镜像重跑 `node node_modules/electron/install.js` |
| 成就不弹 Steam 通知 | 没通过 Steam 客户端启动，或后台成就 API 名称与代码不一致 |
| 覆盖层（Shift+Tab）不出现 | 未接入 `steamworks.js`，或被其他覆盖层抢占 |
| 玩家报「找不到 steam_api64.dll」 | `steamworks.js` 依赖 Steam 客户端环境；正式包必须从 Steam 启动 |
| Windows 弹 SmartScreen | 未做代码签名；从 Steam 启动不受影响 |
