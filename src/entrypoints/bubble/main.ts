// The camera bubble's picture (SPEC §8.1). Framed into the recorded tab by the bubble content script;
// as an extension page, it uses the camera permission Prism was given once.
// It keeps itself alive: a stalled picture is restarted, a dropped camera is reconnected, and each
// of those is reported (via the page's bubble script) to the diagnostics log.

const video = document.querySelector('video')!;
const note = document.querySelector('p')!;
const CONSTRAINTS: MediaStreamConstraints = { video: { width: { ideal: 480 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false };

let stream: MediaStream | undefined;
let readySent = false;

function say(text: string) {
  note.textContent = text;
  note.hidden = false;
}
const post = (msg: object) => parent.postMessage({ ...msg }, '*');
const report = (detail: string) => post({ prismBubble: 'log', text: detail });

async function connect(again: boolean) {
  try {
    stream?.getTracks().forEach((t) => t.stop());
    stream = await navigator.mediaDevices.getUserMedia(CONSTRAINTS);
    const track = stream.getVideoTracks()[0]!;
    track.addEventListener('ended', () => {
      report(`camera ended (${track.label || 'camera'}): reconnecting`);
      void connect(true);
    });
    track.addEventListener('mute', () => report('camera muted by the system'));
    track.addEventListener('unmute', () => report('camera unmuted'));
    video.srcObject = stream;
    await video.play().catch(() => {});
    note.hidden = true;
    if (again) report('camera reconnected');
  } catch (e) {
    const err = e as DOMException;
    if (again) {
      report(`camera reconnect failed: ${err.name}`);
      return say('Camera lost');
    }
    if (err.name !== 'NotAllowedError') {
      say('No camera found');
      return post({ prismBubble: 'error', text: 'No camera found' });
    }
    // Allowed for Prism yet refused here: the site's own policy blocks cameras in frames.
    const state = await navigator.permissions.query({ name: 'camera' as PermissionName }).then((p) => p.state, () => 'prompt');
    const text = state === 'granted' ? 'This site blocks the camera' : 'Camera not allowed';
    say(text);
    post({ prismBubble: 'error', text });
  }
}

// Tell the page the picture is live, so the bubble (and the recording) can start.
video.addEventListener('playing', () => {
  if (readySent) return;
  readySent = true;
  post({ prismBubble: 'ready' });
});

// Watchdog: the picture must keep moving. Paused → play again; frozen for 3 s → reconnect.
let lastTime = -1;
let frozenFor = 0;
setInterval(() => {
  if (!readySent || !stream) return;
  const track = stream.getVideoTracks()[0];
  // A track can end without an 'ended' event (e.g. stopped by the browser): catch that too.
  if (track?.readyState === 'ended') {
    report('camera stopped: reconnecting');
    return void connect(true);
  }
  if (video.paused) {
    report('camera picture paused: resuming');
    void video.play().catch(() => {});
  }
  if (video.currentTime === lastTime && track?.readyState === 'live' && !track.muted) frozenFor++;
  else frozenFor = 0;
  lastTime = video.currentTime;
  if (frozenFor >= 3) {
    frozenFor = 0;
    report('camera picture froze for 3 s: reconnecting');
    void connect(true);
  }
}, 1000);

// The bubble went away (recording stopped): turn the camera light off.
addEventListener('pagehide', () => stream?.getTracks().forEach((t) => t.stop()));

void connect(false);
