"use strict";
// 在 Web Worker 中并行解码二维码：fetch → createImageBitmap → OffscreenCanvas
// 降采样 → getImageData → jsQR。整条链路都在 worker（多核并行，主线程不卡）。
importScripts("jsQR.js");

self.onmessage = async (ev) => {
  const task = ev.data;
  try {
    const resp = await fetch(task.dataURL || task.src);
    const bmp = await createImageBitmap(await resp.blob());
    const cap = task.cap || 1200;
    const scale = Math.min(1, cap / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const oc = new OffscreenCanvas(w, h);
    const ctx = oc.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h);
    if (bmp.close) bmp.close();
    const res = jsQR(d.data, w, h, { inversionAttempts: task.invert || "dontInvert" });
    self.postMessage(res && res.data ? { id: task.id, kind: task.kind, data: res.data } : { id: task.id, data: null });
  } catch (e) {
    self.postMessage({ id: task.id, data: null, error: String(e) });
  }
};
