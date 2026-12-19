// Engine room: reads tab-capture frames for full-page method B (SPEC §19 R1), and runs OCR (SPEC §11).
// Frames come straight off the track (WebCodecs), because an offscreen document never renders,
// so <video> + requestVideoFrameCallback never fires here.

import type { ToOffscreen } from '@/lib/messages';
import { Stitcher } from '@/lib/image';
import { saveBlob } from '@/lib/store';
import { getCapture, setOcr } from '@/lib/captures';
import { allText, linesFromBlocks } from '@/lib/livetext';
import { createWorker, OEM, type Worker } from 'tesseract.js';
import * as recorder from './recorder';

// Tab capture emits a frame only when the page changes. On a still page the only change is our scroll,
// so any frame after it shows the scrolled page; on an animated page the newest frame does too, because
// the content script waits for rendering to settle before the grab.
const FRAME_TIMEOUT_MS = 250;

declare class MediaStreamTrackProcessor {
  constructor(init: { track: MediaStreamTrack });
  readable: ReadableStream<VideoFrame>;
}

let stream: MediaStream | undefined;
let stitcher: Stitcher | undefined;
let latest: VideoFrame | undefined;
let latestAt = 0; // Date.now() when `latest` arrived; wall clock is shared with the background
let onFrame: (() => void) | undefined;
let timeouts = 0;
let waited = 0;

browser.runtime.onMessage.addListener((msg: ToOffscreen, _sender, sendResponse) => {
  if (msg.to !== 'offscreen') return;
  handle(msg).then(sendResponse, (e) => sendResponse({ error: String(e?.message ?? e) }));
  return true;
});

async function handle(msg: ToOffscreen) {
  switch (msg.type) {
    case 'b-start': {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          // Chrome-specific constraint shape for tab capture.
          mandatory: {
            chromeMediaSource: 'tab',
            chromeMediaSourceId: msg.streamId,
            minWidth: Math.round(msg.viewportWidth * msg.dpr),
            maxWidth: Math.round(msg.viewportWidth * msg.dpr),
            minHeight: Math.round(msg.viewportHeight * msg.dpr),
            maxHeight: Math.round(msg.viewportHeight * msg.dpr),
          },
        } as MediaTrackConstraints,
      });
      readFrames(stream.getVideoTracks()[0]!);
      if (!(await frameAfter(0, 2000))) throw new Error('Tab capture produced no frames');
      stitcher = new Stitcher(msg.clip, msg.totalHeight, msg.viewportWidth);
      timeouts = 0;
      waited = 0;
      return { videoWidth: latest!.displayWidth, videoHeight: latest!.displayHeight };
    }
    case 'b-grab': {
      const t0 = Date.now();
      if (!(await frameAfter(msg.scrolledAt))) timeouts++;
      waited += Date.now() - t0;
      stitcher!.add(latest!, latest!.displayWidth, latest!.displayHeight, msg.y);
      return true;
    }
    case 'b-finish': {
      const s = stitcher!;
      stream?.getTracks().forEach((t) => t.stop());
      stream = undefined;
      latest?.close();
      latest = undefined;
      await saveBlob('latest', await s.finish());
      return { timeouts, waited, clipped: s.clipped, scale: s.scale };
    }
    case 'b-stop':
      stream?.getTracks().forEach((t) => t.stop());
      stream = undefined;
      latest?.close();
      latest = undefined;
      stitcher = undefined;
      return true;
    case 'rec-start':
      return recorder.start(msg.streamId, msg.width, msg.height, msg.mic, msg.meta);
    case 'rec-pause':
      return recorder.pause(msg.on);
    case 'rec-stop':
      return { id: await recorder.stop(msg.keep) };
    case 'rec-state':
      return recorder.state();
    case 'media-state': {
      // Prism's own camera / mic permission (extension pages share it).
      const q = (name: string) => navigator.permissions.query({ name: name as PermissionName }).then((p) => p.state, () => 'prompt');
      return { camera: await q('camera'), mic: await q('microphone') };
    }
    case 'ocr':
      for (const id of msg.ids) if (!queue.includes(id)) queue.push(id);
      void drain();
      return true;
    case 'ocr-now': {
      // Someone is waiting (Copy text before background OCR got to it): jump the queue.
      const c = await getCapture(msg.id);
      if (c?.ocrLines) return { text: allText(c.ocrLines), lines: c.ocrLines };
      return read(msg.id);
    }
  }
}

// ── OCR ──────────────────────────────────────────────────────────────────────
// One Tesseract worker, created on first use, fed one capture at a time.
// Everything it needs ships inside the extension, so nothing is downloaded.

const OCR_MAX_HEIGHT = 8000; // very tall full pages: read the top part, keep indexing time bounded
const queue: string[] = [];
let draining = false;
let ocr: Promise<Worker> | undefined;

const ocrWorker = () =>
  (ocr ??= createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: browser.runtime.getURL('/ocr/worker.min.js'),
    corePath: browser.runtime.getURL('/ocr/tesseract-core-simd-lstm.wasm.js'),
    langPath: new URL('/ocr', location.origin).href,
    workerBlobURL: false,
    gzip: true,
    cacheMethod: 'none',
  }));

// One OCR job at a time; the worker is single-threaded and a second job would only wait inside it.
let busy: Promise<unknown> = Promise.resolve();

function read(id: string) {
  const job = busy.then(async () => {
    const c = await getCapture(id);
    if (!c) return { text: '', lines: [] };
    if (c.ocrLines) return { text: allText(c.ocrLines), lines: c.ocrLines };
    try {
      const bmp = await createImageBitmap(c.blob);
      const h = Math.min(bmp.height, OCR_MAX_HEIGHT);
      const canvas = new OffscreenCanvas(bmp.width, h);
      canvas.getContext('2d')!.drawImage(bmp, 0, 0);
      bmp.close();
      const { data } = await (await ocrWorker()).recognize(await canvas.convertToBlob(), {}, { text: true, blocks: true });
      const lines = linesFromBlocks(data.blocks as never);
      await setOcr(id, data.text.replace(/\s+/g, ' ').trim(), lines);
      return { text: allText(lines), lines };
    } catch (e) {
      console.warn('OCR failed', id, e);
      await setOcr(id, '', []);
      return { text: '', lines: [] };
    }
  });
  busy = job.catch(() => {});
  return job;
}

async function drain() {
  if (draining) return;
  draining = true;
  try {
    while (queue.length) {
      const id = queue.shift()!;
      const c = await getCapture(id);
      if (!c || c.ocrLines) continue;
      await read(id);
    }
  } finally {
    draining = false;
  }
}

// Keeps only the newest frame; older ones are closed immediately so GPU memory stays flat.
async function readFrames(track: MediaStreamTrack) {
  const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    latest?.close();
    latest = value;
    latestAt = Date.now();
    onFrame?.();
  }
}

// Resolves true once the newest frame arrived after `t`, false on timeout (the newest frame is used anyway).
function frameAfter(t: number, timeout = FRAME_TIMEOUT_MS): Promise<boolean> {
  if (latest && latestAt >= t) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      onFrame = undefined;
      resolve(false);
    }, timeout);
    onFrame = () => {
      if (latestAt < t) return;
      clearTimeout(timer);
      onFrame = undefined;
      resolve(true);
    };
  });
}
