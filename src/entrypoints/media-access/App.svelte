<script lang="ts">
  // One-time permission for the camera bubble and voice-over (SPEC §8.1). Chrome can only ask from a
  // visible Prism page; once allowed here, recordings use both without asking again.
  const want = new URLSearchParams(location.search);
  const camera = want.get('camera') === '1';
  const mic = want.get('mic') === '1';
  const tab = Number(want.get('tab')) || 0; // set when a recording is waiting on this
  let state = $state<'idle' | 'done' | 'denied' | 'restart'>('idle');

  async function allow() {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: camera, audio: mic });
      s.getTracks().forEach((t) => t.stop());
      state = 'done';
      if (!tab) return void setTimeout(() => window.close(), 1200);
      // Back to the tab, and the recording you asked for starts there.
      const r = (await browser.runtime.sendMessage({ to: 'bg', type: 'rec-start', tabId: tab })) as { ok: boolean };
      if (r?.ok || (r as { needsPermission?: boolean })?.needsPermission) window.close();
      else state = 'restart';
    } catch {
      state = 'denied';
    }
  }
  const what = camera && mic ? 'camera and microphone' : camera ? 'camera' : 'microphone';
</script>

<main>
  <img src="/icon/128.png" alt="" width="56" height="56" />
  {#if state === 'restart'}
    <h1>Allowed.</h1>
    <p class="muted">Go back to your tab and press Record again.</p>
  {:else if state === 'done'}
    <h1>All set.</h1>
    <p class="muted">{tab ? 'Starting your recording…' : 'Start your recording from the Prism menu.'}</p>
  {:else}
    <h1>Allow your {what} for recordings</h1>
    <p class="muted">
      {#if camera}Your camera shows in a small bubble on the page you record.{/if}
      {#if mic}Your voice is mixed with the tab’s sound.{/if}
      Chrome asks once; nothing leaves this computer.
    </p>
    <button onclick={allow}>Allow {what}</button>
    <p class="hint">When Chrome asks, choose <strong>Allow while visiting the site</strong>. “Allow this time” stops working as soon as this page closes, and your camera would go dark mid-recording.</p>
    {#if state === 'denied'}
      <p class="warn">Chrome didn’t allow it. Click the camera icon in the address bar to change that, then try again.</p>
    {/if}
  {/if}
</main>

<style>
  main {
    max-width: 440px;
    margin: 18vh auto 0;
    padding: 0 16px;
    text-align: center;
  }
  h1 {
    font-size: 20px;
    margin: 20px 0 8px;
  }
  .muted {
    color: var(--muted);
    line-height: 1.5;
  }
  button {
    all: unset;
    cursor: pointer;
    margin-top: 20px;
    height: 40px;
    padding: 0 20px;
    border-radius: 8px;
    font-weight: 600;
    background: var(--signal);
    color: var(--on-signal);
  }
  button:focus-visible {
    outline: 2px solid var(--signal);
    outline-offset: 2px;
  }
  .hint {
    margin-top: 16px;
    font-size: 13px;
    color: var(--muted);
    line-height: 1.5;
  }
  .warn {
    margin-top: 16px;
    color: var(--fail);
    font-size: 13px;
  }
</style>
