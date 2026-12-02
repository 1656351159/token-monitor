# Token Monitor · 横屏大盘 & 额度监控魔改版

![Platform](https://img.shields.io/badge/Platform-Windows-0078D6?style=flat-square)
![Electron](https://img.shields.io/badge/Electron-Desktop-47848F?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-2EA44F?style=flat-square)

> 面向桌面大屏定制的 AI 编程 Token 与额度监控面板：默认横屏嵌入大盘、支持 `Win+D` 不消失贴壁纸、60 秒后台 SQLite 额度走势记录，以及 Antigravity / Codex 官方全局空投雷达。

<p align="center">
  <img src="docs/screenshots/01-dashboard.png" alt="横屏嵌入式仪表盘主界面" width="860" />
</p>

## 功能一览

### 1. 横屏嵌入式仪表盘 & 贴壁纸常驻
默认以 `1280×800` 横屏工作台打开，将原本独立的仪表盘直接嵌在主页中，顶部一行整合「总览 / 趋势」与「今日 / 昨日 / 本周 / 7天 / 30天 / 本月 / 总计」切换。点击右上角 `⇩` 贴壁纸模式后，按下 `Win+D` 回到桌面也不会隐藏窗口。

### 2. 额度走势（SQLite 历史曲线 + 续航预测）
后台每 60 秒常驻采样写入本机 SQLite 历史库，支持按平台（反重力 / Codex）和常用窗口（`5小时 / 7天` 与 `1小时 / 24小时 / 30天`）查看剩余额度折线图，自动计算当前消耗速度下的预计耗尽时间，并在 Weekly 归零锁死时高亮提示。

<p align="center">
  <img src="docs/screenshots/02-quota-trends.png" alt="额度走势与续航预测" width="860" />
</p>

### 3. 刷新监控（官方全局空投雷达 + 本机倒计时）
主进程聚合 Antigravity（`antigravity-resets` / `varunreset`）与 Codex（`codex-resets`）官方重置雷达，展示距上次全局重置时间、下次空投预测概率及简体中文公告，并提供一键外部浏览器打开原推与新空投 / 回满 / 低额度桌面通知。

<p align="center">
  <img src="docs/screenshots/03-refresh-monitor.png" alt="官方空投雷达与本机刷新看板" width="860" />
</p>

### 4. 本机历史回满记录（5h / 周额度分离）
自动从 SQLite 历史采样点回溯识别周期刷新与额度回升事件，并将 `5h 历史回满` 与 `周额度历史回满` 分页展示，直观对比每次刷新前后的剩余额度变化。

<p align="center">
  <img src="docs/screenshots/04-refill-history.png" alt="本机历史回满记录" width="860" />
</p>

## 快速使用

```bash
npm ci
npm start

# Windows 打包免安装目录版（输出至 dist/win-unpacked）
CSC_IDENTITY_AUTO_DISCOVERY=false npm run dist:win:dir
```

---

<details>
<summary>更多说明（改动清单 / 测试验证 / 致谢与协议）</summary>

- **主要定制改动**：
  - 窗口默认改为 `1280×800` 横屏侧边栏布局，使用 Electron `WebContentsView` 原生内嵌大盘（保持原 `CSP frame-ancestors 'none'` 不降级）。
  - 顶部标题栏统一整合大盘 `[总览 | 趋势]` 与中文时间段切换，移除竖屏切换按钮并精简重复导航入口。
  - Windows 贴壁纸模式通过 Win32 `GWLP_HWNDPARENT` 挂接桌面层，实现 `Win+D` 不消失且不遮挡常规窗口。
  - 扩展 `limits-history.sqlite` 只读跨度查询与历史回满回溯，新增「额度走势」与「刷新监控」两个独立工作台页面及桌面通知。
- **验证命令**：`npm run lint`、`npm run typecheck`、`node --test tests/electron/landscapeLayout.test.js tests/electron/quotaMonitor.test.js`
- **上游致谢**：Based on [Javis603/token-monitor](https://github.com/Javis603/token-monitor) (`v0.103.0`, MIT License)
- **License**：见仓库根目录 [LICENSE](LICENSE)

</details>
