// Engine room: reads tab-capture frames for full-page method B (SPEC §19 R1).
// Frames come straight off the track (WebCodecs), because an offscreen document never renders,
// so <video> + requestVideoFrameCallback never fires here.

import type { ToOffscreen } from '@/lib/messages';
import { Stitcher } from '@/lib/image';
import { saveBlob } from '@/lib/store';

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
      stitcher = new Stitcher(msg.viewportWidth, msg.totalHeight);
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
