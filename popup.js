"use strict";

const statusEl = document.getElementById("status");
const resultsEl = document.getElementById("results");
const countEl = document.getElementById("count");
const rescanBtn = document.getElementById("rescan");

const CAP_IMG = 1200;        // jsQR 兜底路径：图片/画布降采样上限
const CAP_SHOT = 1600;       // jsQR 兜底路径：截图上限
const MIN_DIM = 40;
const ASPECT_MIN = 0.33;
const ASPECT_MAX = 3.0;

/* ---------- 原生解码器（主路径，快一个量级且支持单图多码） ---------- */
const HAS_BD = ("BarcodeDetector" in self);
let detector = null;
if (HAS_BD) {
  detector = new BarcodeDetector({ formats: ["qr_code"] });
  // 预热：Vision 框架首次初始化约 150ms，提前和取页面/截图并行，省掉首个码的等待
  try {
    const c = document.createElement("canvas");
    c.width = 2; c.height = 2;
    detector.detect(c).catch(() => {});
  } catch (e) {}
}

async function decodeNative(urlOrDataUrl) {
  const blob = await (await fetch(urlOrDataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  try {
    const codes = await detector.detect(bmp);
    return codes.map((c) => c.rawValue).filter(Boolean);
  } finally {
    if (bmp.close) bmp.close();
  }
}

/* ---------- 注入页面收集候选图像 ---------- */
function collectCandidatesInPage() {
  const out = [];
  const seen = new Set();
  for (const img of document.images) {
    const src = img.currentSrc || img.src;
    if (!src || seen.has(src)) continue;
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (w < 40 || h < 40) continue;
    seen.add(src);
    out.push({ kind: "img", src, w, h });
  }
  let ci = 0;
  for (const c of document.querySelectorAll("canvas")) {
    if (c.width < 40 || c.height < 40) continue;
    try {
      out.push({ kind: "canvas", dataURL: c.toDataURL("image/png"), w: c.width, h: c.height, idx: ci++ });
    } catch (e) {}
  }
  let si = 0;
  for (const svg of document.querySelectorAll("svg")) {
    const r = svg.getBoundingClientRect();
    if (r.width < 40 || r.height < 40) continue;
    try {
      const xml = new XMLSerializer().serializeToString(svg);
      out.push({
        kind: "svg",
        dataURL: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml),
        w: Math.round(r.width), h: Math.round(r.height), idx: si++,
      });
    } catch (e) {}
  }
  return out;
}

function keep(c) {
  if (c.w < MIN_DIM || c.h < MIN_DIM) return false;
  const r = c.w / c.h;
  return r >= ASPECT_MIN && r <= ASPECT_MAX;
}

/* ---------- 主流程 ---------- */
function isUrl(s) { return /^(https?:\/\/|ftp:\/\/)/i.test(s.trim()); }

async function scan() {
  resultsEl.innerHTML = "";
  countEl.textContent = "";
  setStatus("正在扫描当前页面…");

  let tab;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch (e) {
    return setStatus("无法获取当前标签页。", true);
  }
  if (!tab || /^(chrome|edge|about|chrome-extension|devtools):/i.test(tab.url || "") ||
      /chromewebstore\.google\.com/.test(tab.url || "")) {
    return setStatus("当前页面受浏览器限制，无法扫描（如浏览器内置页 / 扩展商店）。", true);
  }

  try {
    if (HAS_BD) await scanNative(tab);
    else await scanJsQR(tab);
  } catch (e) {
    setStatus("扫描出错：" + (e && e.message ? e.message : e), true);
  }
}

/* ---------- 原生路径：截图快路径 + 图片并发，渐进渲染 ---------- */
async function scanNative(tab) {
  const found = new Map();
  const add = (kind, vals) => {
    for (const v of vals) {
      if (!v || found.has(v)) continue;
      found.set(v, true);
      appendCard({ data: v, kind }, found.size);
      setStatus("");
      countEl.textContent = `${found.size} 个二维码`;
    }
  };

  // 截图快路径：一次 detect 找出所有可见二维码（最快出结果）
  const shotP = chrome.tabs
    .captureVisibleTab(tab.windowId, { format: "png" })
    .then((shot) => (shot ? decodeNative(shot).then((v) => add("screenshot", v)) : null))
    .catch(() => {});

  // 页面图片/画布/SVG：并发 detect（每个约 5ms），覆盖离屏/高清原图
  const imgsP = chrome.scripting
    .executeScript({ target: { tabId: tab.id, allFrames: true }, func: collectCandidatesInPage })
    .then((frames) => {
      const raw = frames.flatMap((f) => (f && Array.isArray(f.result) ? f.result : []));
      return Promise.all(
        raw.filter(keep).map((c) => decodeNative(c.dataURL || c.src).then((v) => add(c.kind, v)).catch(() => {}))
      );
    })
    .catch(() => {});

  await Promise.all([shotP, imgsP]);
  if (found.size === 0) render([]);
}

/* ---------- 兜底路径：jsQR + Worker 池（无原生 BarcodeDetector 时） ---------- */
async function decodeOnMain(task) {
  try {
    const resp = await fetch(task.dataURL || task.src);
    const bmp = await createImageBitmap(await resp.blob());
    const cap = task.cap || CAP_IMG;
    const scale = Math.min(1, cap / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h);
    const res = jsQR(d.data, w, h, { inversionAttempts: "dontInvert" });
    return res && res.data ? { id: task.id, kind: task.kind, data: res.data } : { id: task.id, data: null };
  } catch (e) {
    return { id: task.id, data: null };
  }
}

function runPool(tasks, onResult) {
  return new Promise((resolve) => {
    if (tasks.length === 0) return resolve();
    let workers = [];
    const n = Math.max(1, Math.min(navigator.hardwareConcurrency || 4, tasks.length));
    try {
      for (let i = 0; i < n; i++) workers.push(new Worker("qr-worker.js"));
    } catch (e) {
      workers.forEach((w) => w.terminate());
      workers = [];
    }
    let next = 0, done = 0;
    const total = tasks.length;
    const finish = () => { workers.forEach((w) => w.terminate()); resolve(); };
    if (workers.length === 0) {
      tasks.forEach(async (t) => { onResult(await decodeOnMain(t)); if (++done === total) finish(); });
      return;
    }
    const assign = (w) => { if (next >= total) return; w.postMessage(tasks[next++]); };
    workers.forEach((w) => {
      w.onmessage = (ev) => { onResult(ev.data); if (++done === total) return finish(); assign(w); };
      w.onerror = () => { if (++done === total) return finish(); assign(w); };
    });
    workers.forEach(assign);
  });
}

async function scanJsQR(tab) {
  const found = new Map();
  const collectP = chrome.scripting
    .executeScript({ target: { tabId: tab.id, allFrames: true }, func: collectCandidatesInPage })
    .then((frames) => frames.flatMap((f) => (f && Array.isArray(f.result) ? f.result : [])))
    .catch(() => []);
  const shotP = chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" }).catch(() => null);
  const [raw, shot] = await Promise.all([collectP, shotP]);

  const tasks = [];
  let id = 0;
  for (const c of raw) { if (keep(c)) tasks.push({ ...c, id: id++, cap: CAP_IMG }); }
  if (shot) tasks.push({ kind: "screenshot", dataURL: shot, id: id++, cap: CAP_SHOT });

  if (tasks.length === 0) return render([]);
  setStatus(`正在并行解码 ${tasks.length} 个候选图像…`);

  await runPool(tasks, (res) => {
    if (res && res.data && !found.has(res.data)) {
      found.set(res.data, true);
      appendCard({ data: res.data, kind: res.kind }, found.size);
      setStatus("");
      countEl.textContent = `${found.size} 个二维码`;
    }
  });
  if (found.size === 0) render([]);
}

/* ---------- 渲染 ---------- */
function setStatus(text, isError) {
  statusEl.textContent = text;
  statusEl.className = isError ? "status error" : "status";
  statusEl.style.display = text ? "block" : "none";
}

const KIND_LABEL = { img: "页面图片", canvas: "画布 Canvas", svg: "SVG", screenshot: "可见区域截图" };

function appendCard(item, index) {
  const li = document.createElement("li");
  li.className = "item";

  const idx = document.createElement("span");
  idx.className = "idx";
  idx.textContent = index;
  li.appendChild(idx);

  const body = document.createElement("div");
  body.className = "body";

  const content = document.createElement(isUrl(item.data) ? "a" : "div");
  content.className = "content";
  content.textContent = item.data;
  if (isUrl(item.data)) {
    content.href = item.data;
    content.target = "_blank";
    content.rel = "noopener noreferrer";
  }
  body.appendChild(content);

  const meta = document.createElement("div");
  meta.className = "meta";

  const kind = document.createElement("span");
  kind.className = "kind";
  kind.textContent = KIND_LABEL[item.kind] || item.kind || "";
  meta.appendChild(kind);

  const actions = document.createElement("div");
  actions.className = "actions";

  const copyBtn = document.createElement("button");
  copyBtn.textContent = "复制";
  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(item.data);
      copyBtn.textContent = "已复制";
      copyBtn.classList.add("copied");
      setTimeout(() => { copyBtn.textContent = "复制"; copyBtn.classList.remove("copied"); }, 1200);
    } catch (e) {}
  });
  actions.appendChild(copyBtn);

  if (isUrl(item.data)) {
    const openBtn = document.createElement("button");
    openBtn.textContent = "打开";
    openBtn.addEventListener("click", () => chrome.tabs.create({ url: item.data }));
    actions.appendChild(openBtn);
  }

  meta.appendChild(actions);
  body.appendChild(meta);
  li.appendChild(body);
  resultsEl.appendChild(li);
}

function render(items) {
  resultsEl.innerHTML = "";
  if (items.length === 0) {
    setStatus("");
    const li = document.createElement("li");
    li.className = "empty";
    li.innerHTML = "未在当前页面检测到二维码。<br>可尝试滚动到二维码可见后点击右上角 ↻ 重新扫描。";
    resultsEl.appendChild(li);
    countEl.textContent = "0 个结果";
    return;
  }
  setStatus("");
  countEl.textContent = `${items.length} 个二维码`;
  items.forEach((it, i) => appendCard(it, i + 1));
}

rescanBtn.addEventListener("click", scan);
document.addEventListener("DOMContentLoaded", scan);
