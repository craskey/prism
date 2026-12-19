// The camera bubble's picture (SPEC §8.1). Framed into the recorded tab by the bubble content script;
// as an extension page, it uses the camera permission Prism was given once.

const video = document.querySelector('video')!;
const note = document.querySelector('p')!;

function say(text: string) {
  note.textContent = text;
  note.hidden = false;
}

navigator.mediaDevices
  .getUserMedia({ video: { width: { ideal: 480 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false })
  .then((stream) => {
    video.srcObject = stream;
    // Tell the page the picture is live, so the bubble (and the recording) can start.
    video.addEventListener('playing', () => parent.postMessage({ prismBubble: 'ready' }, '*'), { once: true });
    // The bubble went away (recording stopped): turn the camera light off.
    addEventListener('pagehide', () => stream.getTracks().forEach((t) => t.stop()));
  })
  .catch(async (e: DOMException) => {
    if (e.name !== 'NotAllowedError') {
      say('No camera found');
      return parent.postMessage({ prismBubble: 'error', text: 'No camera found' }, '*');
    }
    // Allowed for Prism yet refused here: the site's own policy blocks cameras in frames.
    const state = await navigator.permissions.query({ name: 'camera' as PermissionName }).then((p) => p.state, () => 'prompt');
    const text = state === 'granted' ? 'This site blocks the camera' : 'Camera not allowed';
    say(text);
    parent.postMessage({ prismBubble: 'error', text }, '*');
  });
