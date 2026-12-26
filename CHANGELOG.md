# 逆轨 COUNTERORBIT 桌面版 · 更新日志

记录**桌面版《逆轨 COUNTERORBIT》**（Electron + Canvas 2D）每次版本变更，按版本号倒序排列。
版本号见 `package.json`，安装包通过 GitHub Releases 分发，日期均为 2026 年，提交哈希可在 `git log` 中核对。

抖音小站互动内容的版本记录见 `../co-douyin/CHANGELOG.md`。

---

### 1.1.2 · 2026-12-25

**Changed**
- 自动更新源从 GitHub Releases 迁至腾讯云 COS 默认域名（`https://counterorbit-update-1578718313.cos.ap-guangzhou.myqcloud.com/latest.json`），解决国内访问 `github.com` 不稳定导致更新检查时灵时不灵的问题。以后发版只需覆盖 COS 上同名 `latest.json`，代码无需改动。
- 更新检查链路完整闭环：COS 读取版本信息 → 比对 → 下载链接指向 GitHub Release 的 exe。

**Fixed**
- `co:check-update` 改用 `PKG.version` 取当前版本。原先用 `app.getVersion()`，在非打包运行（`npm start` / `e2e`）时会返回 Electron 版本号 `45.8.2`，导致版本比较失真。

**验证**：COS 地址 0.97s 返回 200 + `application/json`；e2e 19 项全过；安装包内 asar 核对含光束修复、版本号与 COS 地址。

提交：`072f839`、`c64b396`

---

### 1.1.1 · 2026-12-25

**Fixed**
- **扫荡光束对齐会封死全部三条轨道的公平性 bug**：`placeBeams` 原先给每束光束不同角速度（0.55 / -0.75 / 0.95），相邻两束周期性对齐到同一角度，span `[0,1]` 与 `[1,2]` 并集覆盖全部三条轨道，玩家无路可躲；受影响关卡包括 `pulsar-3/4/5` 与无尽模式第 9 波起。
- 改为整组光束**同向同速刚体旋转 + 等分摆放**，最小夹角 `TAU/n`（3 束时 2.0944 rad），是安全阈值 0.2631 rad 的 8 倍，任意角度至少留一条安全轨道。

**验证**：2700 个光束构型专项检查（封死 0 次、角速度不一致 0、相对夹角漂移 0）；`smoke` 1350 局 8 项全过；`e2e` 18 项全过。

提交：`7837ca3`、`9ce0c5f`

---

### 1.1.0 · 2026-12-24

首次纳入 Git 管理并公开至 [GitHub](https://github.com/llh1030/counterorbit)（MIT 协议）。

**Added**
- 三幕十五关 + 无尽深渊，每关三档速度（对应 1/2/3 星），14 项成就。
- 逻辑层与渲染层分离：`sim.js` 纯数据无 DOM，可在 Node 中直接运行；固定 120 Hz 步进与渲染解耦。
- 工具链：`smoke`（逻辑冒烟，1350 局）/ `e2e`（端到端）/ `shot`（截图）/ `make-icon`。
- 内置轻量更新检查（当时 `UPDATE_FEED` 留空、功能关闭）与可选 Steamworks 接口。
- 补齐 `LICENSE`、`.gitattributes`、`.gitignore`，README 增加 GitHub Releases 发版流程。

**Fairness / 稳定性**
- `wouldSeal()` 公平性铁律防止静止雷封死；`spawnShard` 两轮失败自动拆掉一颗静止雷防软锁；存档 v1→v2 自动合并。

提交：`690b1ca`、`0bee718`

---

## 后续发版时如何追加

在新版本顶部插入条目，格式：

```markdown
### X.Y.Z · YYYY-MM-DD

**Added / Changed / Fixed**
- 一句话说明改了什么、为什么改

**验证**：关键测试结论
```

桌面版发版流程见 README「自己分发与更新」：改版本号 → 打包 → 新建 GitHub Release 传 exe → 覆盖 COS 上的 `latest.json`（代码不用改）。
