// Screen recording (SPEC §8.1), run in the offscreen document so it survives the popup closing and
// the service worker sleeping. Tab sound keeps playing for you while it's recorded.

import { saveVideo, type CaptureMeta } from '@/lib/captures';

export const LIMIT_S = 300; // 5 minutes: keeps files shareable
const BITRATE = 3_500_000; // ~130 MB at the limit
const LONG_SIDE = 1920; // sharp text, sane size, even from a Retina tab

declare class ImageCapture {
  constructor(track: MediaStreamTrack);
  grabFrame(): Promise<ImageBitmap>;
}

type Meta = Omit<CaptureMeta, 'kind' | 'scale'>;

let rec: {
  recorder: MediaRecorder;
  stream: MediaStream;
  voice?: MediaStream;
  audio?: AudioContext;
  chunks: Blob[];
  poster?: Blob;
  meta: Meta;
  mime: string;
  elapsed: number; // seconds recorded, pauses excluded
  tick: ReturnType<typeof setInterval>;
  done: Promise<string | null>; // the saved capture's id; null when discarded
  keep: boolean;
} | null = null;

// MP4 when Chrome can write it (instant Save, plays everywhere); WebM otherwise.
const MIMES = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];

const tell = (msg: object) => browser.runtime.sendMessage({ to: 'bg', ...msg }).catch(() => {});

export async function start(streamId: string, width: number, height: number, mic: boolean, meta: Meta) {
  if (rec) throw new Error('Already recording');
  const s = Math.min(1, LONG_SIDE / Math.max(width, height));
  const w = Math.round((width * s) / 2) * 2;
  const h = Math.round((height * s) / 2) * 2;
  const tab = { chromeMediaSource: 'tab', chromeMediaSourceId: streamId };
  const stream =
    streamId === 'test'
      ? testStream(w, h)
      : await navigator.mediaDevices.getUserMedia({
          audio: { mandatory: tab },
          video: { mandatory: { ...tab, minWidth: w, maxWidth: w, minHeight: h, maxHeight: h, maxFrameRate: 30 } },
        } as MediaStreamConstraints);

  // One sound track for the video: the tab, plus your voice when the mic is on. Capturing a tab's
  // sound silences it for you, so the tab (never the mic) is also played back to your speakers.
  const audio = new AudioContext();
  const mix = audio.createMediaStreamDestination();
  if (stream.getAudioTracks().length) {
    const tabSound = audio.createMediaStreamSource(stream);
    tabSound.connect(mix);
    tabSound.connect(audio.destination);
  }
  let voice: MediaStream | undefined;
  if (mic) {
    // Allowed once on Prism's permission page; if it's gone, record without it rather than fail.
    voice = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).catch(() => undefined);
    if (voice) audio.createMediaStreamSource(voice).connect(mix);
  }
  const recorded = new MediaStream([...stream.getVideoTracks(), ...mix.stream.getAudioTracks()]);

  const mime = MIMES.find((m) => MediaRecorder.isTypeSupported(m))!;
  const recorder = new MediaRecorder(recorded, { mimeType: mime, videoBitsPerSecond: BITRATE });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);

  let resolve!: (id: string | null) => void;
  const done = new Promise<string | null>((r) => (resolve = r));
  recorder.onstop = async () => {
    const r = rec!;
    clearInterval(r.tick);
    r.stream.getTracks().forEach((t) => t.stop());
    r.voice?.getTracks().forEach((t) => t.stop());
    void r.audio?.close();
    rec = null;
    if (!r.keep || !chunks.length || !r.poster) return resolve(null);
    const blob = new Blob(chunks, { type: r.mime.split(';')[0] });
    const c = await saveVideo(blob, r.meta, r.poster, r.elapsed, r.mime.split(';')[0]!);
    resolve(c.id);
  };

  // The tab closed or Chrome's "Stop sharing" was pressed: keep what was recorded.
  stream.getVideoTracks()[0]!.addEventListener('ended', () => void tell({ type: 'rec-ended' }));

  rec = { recorder, stream, voice, audio, chunks, meta, mime, elapsed: 0, done, keep: true, tick: 0 as never };
  recorder.start(1000);
  // First frame as the poster.
  void new ImageCapture(stream.getVideoTracks()[0]!)
    .grabFrame()
    .then(async (bmp) => {
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      c.getContext('2d')!.drawImage(bmp, 0, 0);
      bmp.close();
      if (rec) rec.poster = await c.convertToBlob({ type: 'image/png' });
    })
    .catch(() => {});
  rec.tick = setInterval(() => {
    if (!rec || rec.recorder.state !== 'recording') return;
    rec.elapsed++;
    void tell({ type: 'rec-tick', elapsed: rec.elapsed });
    if (rec.elapsed >= LIMIT_S) void tell({ type: 'rec-limit' });
  }, 1000);
  return { width: w, height: h, mime, mic: !!voice };
}

// Test build only (see the background): a moving picture and a tone, shaped like the tab.
function testStream(w: number, h: number): MediaStream {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  let n = 0;
  const draw = () => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#3F55E0';
    ctx.fillRect((n * 12) % w, h / 3, w / 8, h / 3);
    n++;
  };
  draw();
  setInterval(draw, 33);
  const video = canvas.captureStream(30);
  const audio = new AudioContext();
  const osc = audio.createOscillator();
  const dest = audio.createMediaStreamDestination();
  osc.connect(dest);
  osc.start();
  return new MediaStream([...video.getVideoTracks(), ...dest.stream.getAudioTracks()]);
}

export function pause(on: boolean) {
  if (!rec) return;
  if (on && rec.recorder.state === 'recording') rec.recorder.pause();
  if (!on && rec.recorder.state === 'paused') rec.recorder.resume();
}

export async function stop(keep: boolean): Promise<string | null> {
  if (!rec) return null;
  rec.keep = keep;
  const done = rec.done;
  if (rec.recorder.state !== 'inactive') rec.recorder.stop();
  return done;
}

export const state = () => (rec ? { recording: true, paused: rec.recorder.state === 'paused', elapsed: rec.elapsed } : { recording: false });
