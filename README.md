# QR Code Detector —— 页面二维码识别 Chrome 扩展

识别当前网页上的所有二维码并在弹窗中列出其内容；若内容是链接则可直接点击打开或复制。

## 功能

- 点击工具栏图标即扫描当前页面，列出全部二维码内容。
- 链接自动变为可点击，并提供「打开」「复制」按钮；非链接提供「复制」。
- 三路扫描覆盖各种二维码渲染方式：
  - **页面图片**（`<img>`，含跨源图片 —— 由扩展用 `fetch` 取字节绕开画布污染）
  - **画布 Canvas / 内联 SVG**（JS 动态生成的二维码）
  - **可见区域截图**（CSS 背景图、视频帧、`<iframe>` 等渲染出来的二维码）
- 结果按内容自动去重，纯文本列表展示（编号 + 内容 + 类型 + 操作按钮），无缩略图。
- 右上角 ↻ 可重新扫描（滚动到二维码可见后再扫更可靠）。

## 安装（加载未打包扩展）

1. Chrome 地址栏打开 `chrome://extensions`。
2. 右上角开启「开发者模式 / Developer mode」。
3. 点「加载已解压的扩展程序 / Load unpacked」，选择本目录 `qr-detector-extension`。
4. 工具栏出现二维码图标，点击即扫描当前页面。

## 文件说明

| 文件 | 作用 |
|------|------|
| `manifest.json` | MV3 清单，声明权限（`activeTab`/`scripting`/`tabs` + `<all_urls>` host 权限） |
| `popup.html` / `popup.css` | 弹窗界面 |
| `popup.js` | 核心：原生 `BarcodeDetector` 主路径（截图 + 图片并发）；无原生时退回 jsQR Worker 池 |
| `qr-worker.js` | 兜底用 Web Worker：`fetch` → `OffscreenCanvas` 降采样 → jsQR 解码 |
| `jsQR.js` | 兜底解码库（jsQR 1.4.0，MIT）；支持原生 `BarcodeDetector` 的环境不会用到 |
| `icons/` | 工具栏图标（由 `gen_icons.py` 生成） |
| `gen_icons.py` | 图标生成脚本（`python3 -I gen_icons.py` 可重新生成） |

## 性能设计

解码是 CPU 密集操作，为避免「点击后卡几秒」做了以下优化：

- **原生 `BarcodeDetector` 主路径**（最关键）：优先用浏览器内置的原生条码解码器（macOS/ChromeOS/Android 的 Chrome 支持，底层走系统框架，C++ 原生）。预热后单次 detect 约 **5ms**，且**一张图能一次找出全部二维码 + 位置**。截图一次 detect 即找出所有可见二维码，基本追平同类商店扩展的速度。
- **截图快路径优先**：先解截图（最快出结果），页面图片/画布/SVG 并发补充（覆盖离屏/高清原图）。
- **预热**：启动即触发一次空 detect，把原生框架 ~150ms 首次初始化和取页面/截图并行掉。
- **Web Worker + jsQR 兜底**：不支持 `BarcodeDetector` 的环境（如 Windows/Linux 的 Chrome）自动退回。此路径再叠加：多核并行、解码前降采样（图片 1200px / 截图 1600px）、预筛选过小/长宽比悬殊的图、`dontInvert` 负例减半。
- **渐进渲染**：每解出一个立即显示，不等全部完成。

> 若需要识别**反色**（白码黑底）二维码：原生路径本身能识别；jsQR 兜底路径把任务的 `invert` 设为 `"attemptBoth"`（会牺牲一些速度）。

## 已知限制

- 受浏览器限制的页面（`chrome://`、扩展商店、扩展页等）无法扫描。
- 可见区域截图这一路对每屏只能解出其中一个二维码；页面图片/画布那一路可逐个解出多个。若页面很长，滚动后再点 ↻。
- 解码在扩展弹窗内进行，需要 `<all_urls>` host 权限以 `fetch` 跨源图片字节（避免画布被污染）。

## 权限说明

- `activeTab` / `tabs`：读取当前标签页、截图可见区域。
- `scripting`：向页面注入脚本以收集 `<img>`/`<canvas>`/`<svg>`。
- `<all_urls>`（host 权限）：`fetch` 跨源二维码图片字节用于解码。扩展不会把页面数据发往任何外部服务，全部在本地处理。
