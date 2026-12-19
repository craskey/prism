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
    // The bubble went away (recording stopped): turn the camera light off.
    addEventListener('pagehide', () => stream.getTracks().forEach((t) => t.stop()));
  })
  .catch(async (e: DOMException) => {
    if (e.name !== 'NotAllowedError') return say('No camera found');
    // Allowed for Prism yet refused here: the site's own policy blocks cameras in frames.
    const state = await navigator.permissions.query({ name: 'camera' as PermissionName }).then((p) => p.state, () => 'prompt');
    say(state === 'granted' ? 'This site blocks the camera' : 'Camera not allowed. Turn it on from the Prism menu.');
  });
