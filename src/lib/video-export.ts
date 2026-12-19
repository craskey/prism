// Getting a recording out (SPEC §8.1): trimmed MP4, a GIF of a short range, one frame as a picture.
// Pages only (uses the DOM and WebCodecs).

import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output } from 'mediabunny';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';

export const GIF_MAX_S = 20;
const GIF_FPS = 8;
const GIF_WIDTH = 720;

// The kept part as MP4. Copies the stream when it can (fast); re-encodes only what it must.
export async function trimToMp4(blob: Blob, start: number, end: number, onProgress?: (p: number) => void): Promise<Blob> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const conversion = await Conversion.init({ input, output, trim: { start, end }, showWarnings: false });
  if (!conversion.isValid) throw new Error(conversion.discardedTracks.map((t) => t.reason).join(', ') || 'This video can’t be converted');
  if (onProgress) conversion.onProgress = onProgress;
  await conversion.execute();
  return new Blob([output.target.buffer!], { type: 'video/mp4' });
}

// Seek and wait until the frame at `t` is on screen.
function seek(video: HTMLVideoElement, t: number) {
  return new Promise<void>((resolve) => {
    if (Math.abs(video.currentTime - t) < 0.001 && video.readyState >= 2) return resolve();
    video.addEventListener('seeked', () => resolve(), { once: true });
    video.currentTime = t;
  });
}

// A short loop: 8 frames a second, 720 wide, from a copy of the video so the player isn't disturbed.
export async function rangeToGif(src: string, start: number, end: number, onProgress?: (p: number) => void): Promise<Blob> {
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.src = src;
  await new Promise((r, j) => ((video.onloadeddata = r), (video.onerror = () => j(new Error('Video could not be read')))));
  const scale = Math.min(1, GIF_WIDTH / video.videoWidth);
  const w = Math.round(video.videoWidth * scale);
  const h = Math.round(video.videoHeight * scale);
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
  const gif = GIFEncoder();
  const frames = Math.max(1, Math.round((end - start) * GIF_FPS));
  for (let i = 0; i < frames; i++) {
    await seek(video, start + i / GIF_FPS);
    ctx.drawImage(video, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    const palette = quantize(data, 256);
    gif.writeFrame(applyPalette(data, palette), w, h, { palette, delay: 1000 / GIF_FPS, repeat: 0 });
    onProgress?.((i + 1) / frames);
  }
  gif.finish();
  video.removeAttribute('src');
  return new Blob([gif.bytes()], { type: 'image/gif' });
}

// The frame on screen right now, full size.
export function frameToPng(video: HTMLVideoElement): Promise<Blob> {
  const c = new OffscreenCanvas(video.videoWidth, video.videoHeight);
  c.getContext('2d')!.drawImage(video, 0, 0);
  return c.convertToBlob({ type: 'image/png' });
}

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
