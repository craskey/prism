// Prism's frame on the recorded page (SPEC §8.1). An extension page, so what Chrome allows here is
// allowed for Prism. It does two jobs:
// 1. Asks for what the recording needs (camera and / or mic, from the URL), right on the page you
//    record: Chrome's own prompt, no separate tab. The mic is only asked for here; the recorder uses it.
// 2. With the camera on, shows your picture, and keeps it alive: a paused picture is restarted, a
//    dropped camera is reconnected once at a time; each event goes to the diagnostics log.

const want = new URLSearchParams(location.search);
const CAM = want.get('cam') === '1';
const MIC = want.get('mic') === '1';
const VIDEO: MediaTrackConstraints = { width: { ideal: 480 }, height: { ideal: 480 }, facingMode: 'user' };
const RECONNECT_MS = 5000;

const video = document.querySelector('video')!;
const note = document.querySelector('p')!;

let stream: MediaStream | undefined;
let readySent = false;
let reconnecting = false;

function say(text: string) {
  note.textContent = text;
  note.hidden = false;
}
const post = (msg: object) => parent.postMessage(msg, '*');
const report = (text: string) => post({ prismBubble: 'log', text });
// Not navigator.permissions: inside a frame on a website it answers for the site ("denied") even
// while Prism's camera works. What getUserMedia does is the only reliable signal.
const PROMPT_AFTER_MS = 500;

// ── 1. ask, on this page ─────────────────────────────────────────────────────

async function start() {
  // No answer within half a second means Chrome's prompt is up: the page shows a note pointing at it.
  const asking = setTimeout(() => post({ prismBubble: 'asking' }), PROMPT_AFTER_MS);
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: CAM ? VIDEO : false, audio: MIC }).finally(() => clearTimeout(asking));
    // The mic was only needed for the permission; the recorder opens it itself.
    s.getAudioTracks().forEach((t) => t.stop());
    if (!CAM) return post({ prismBubble: 'ready' });
    use(s);
  } catch (e) {
    const err = e as DOMException;
    let text = 'the camera didn’t start';
    if (err.name === 'NotFoundError') text = CAM ? 'no camera found' : 'no microphone found';
    else if (err.name === 'NotAllowedError') {
      // The site's own policy can forbid cameras / mics in frames; then no permission would help.
      const policy = (document as Document & { featurePolicy?: { allowsFeature(f: string): boolean } }).featurePolicy;
      const blocked = [CAM && 'camera', MIC && 'microphone'].filter((f): f is string => !!f && policy?.allowsFeature(f) === false);
      text = blocked.length
        ? `this site blocks the ${blocked.join(' and ')}`
        : `${CAM && MIC ? 'camera and microphone' : CAM ? 'camera' : 'microphone'} not allowed`;
    }
    say(text);
    post({ prismBubble: 'error', text });
  }
}

// ── 2. the picture ───────────────────────────────────────────────────────────

function use(s: MediaStream) {
  stream = s;
  const track = s.getVideoTracks()[0]!;
  track.addEventListener('ended', () => void lost(`camera ended (${track.label || 'camera'})`));
  track.addEventListener('mute', () => report('camera muted by the system'));
  track.addEventListener('unmute', () => report('camera unmuted'));
  video.srcObject = s;
  void video.play().catch(() => {});
  note.hidden = true;
}

// One reconnect at a time, given up after a few seconds with the reason (the log tells us why).
async function lost(why: string) {
  if (reconnecting) return;
  reconnecting = true;
  report(`${why}: reconnecting`);
  const attempt = navigator.mediaDevices.getUserMedia({ video: VIDEO, audio: false });
  const timeout = new Promise<never>((_, j) => setTimeout(() => j(new Error('timed out')), RECONNECT_MS));
  try {
    stream?.getTracks().forEach((t) => t.stop());
    use(await Promise.race([attempt, timeout]));
    report('camera reconnected');
    reconnecting = false;
  } catch (e) {
    void attempt.then((s) => s.getTracks().forEach((t) => t.stop()), () => {});
    // Refused outright: Prism's permission is gone (e.g. "Allow this time" ran out). No answer: a
    // prompt Chrome can't show here, which means the same.
    const name = (e as Error).name;
    const revoked = name === 'NotAllowedError' || (e as Error).message === 'timed out';
    report(`camera reconnect failed (${name === 'Error' ? (e as Error).message : name})${revoked ? ': Prism’s camera permission ended (likely “Allow this time”)' : ''}`);
    say(revoked ? 'Camera permission ended' : 'Camera lost');
    post({ prismBubble: 'lost', text: revoked ? 'the camera permission ended (choose “Allow while visiting the site” next time)' : 'the camera was lost' });
  }
}

video.addEventListener('playing', () => {
  if (readySent) return;
  readySent = true;
  post({ prismBubble: 'ready' });
});

// Watchdog: the picture must keep moving. Paused → play; stopped or frozen 3 s → reconnect.
let lastTime = -1;
let frozenFor = 0;
setInterval(() => {
  if (!readySent || !stream || reconnecting) return;
  const track = stream.getVideoTracks()[0];
  if (track?.readyState === 'ended') return void lost('camera stopped');
  if (video.paused) {
    report('camera picture paused: resuming');
    void video.play().catch(() => {});
  }
  frozenFor = video.currentTime === lastTime && track?.readyState === 'live' && !track.muted ? frozenFor + 1 : 0;
  lastTime = video.currentTime;
  if (frozenFor >= 3) {
    frozenFor = 0;
    void lost('camera picture froze for 3 s');
  }
}, 1000);

// The frame went away (recording stopped): turn the camera light off.
addEventListener('pagehide', () => stream?.getTracks().forEach((t) => t.stop()));

void start();
