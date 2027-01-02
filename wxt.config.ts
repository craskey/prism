import { resolve } from 'node:path';
import { defineConfig } from 'wxt';

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-svelte'],
  // `pnpm dev` keeps one browser profile. In a new one Chrome switches developer mode off, and then
  // disables Prism at its first reload. Developer mode is turned on by hand, once (see the README).
  webExt: {
    chromiumProfile: resolve(process.argv.includes('edge') ? '.wxt/edge-data' : '.wxt/chrome-data'),
    keepProfileChanges: true,
  },
  manifest: ({ mode }) => ({
    name: 'Prism',
    description: 'Beyond pixels.',
    permissions: [
      'activeTab',
      'scripting',
      'tabCapture',
      'offscreen',
      'storage',
      'unlimitedStorage',
      'clipboardWrite',
      'contextMenus',
      'downloads',
      'favicon',
      // Console snapshot (SPEC §9): attached for a moment after a capture, only on tabs with DevTools open.
      'debugger',
    ],
    // OCR runs Tesseract compiled to WebAssembly, bundled with the extension (SPEC §12: offline).
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
    optional_host_permissions: ['<all_urls>'],
    // The camera bubble is an extension page framed into the recorded tab, so the camera permission
    // belongs to Prism (asked once), not to every site.
    web_accessible_resources: [{ resources: ['bubble.html'], matches: ['<all_urls>'] }],
    // The automated test build gets all-sites access because no human can press the shortcut there.
    host_permissions: mode === 'test' ? ['<all_urls>'] : [],
    action: { default_title: 'Prism (Alt+Shift+S)' },
    commands: {
      'open-overlay': {
        suggested_key: { default: 'Alt+Shift+S' },
        description: 'Open capture overlay',
      },
      'repeat-capture': {
        suggested_key: { default: 'Alt+Shift+R' },
        description: 'Capture visible area immediately',
      },
      'toggle-flow': {
        suggested_key: { default: 'Alt+Shift+F' },
        description: 'Start or stop a flow',
      },
      'toggle-record': {
        suggested_key: { default: 'Alt+Shift+V' },
        description: 'Start or stop recording this tab',
      },
      // No default key: Chrome allows 4 suggested shortcuts; assign one in chrome://extensions/shortcuts.
      'open-library': { description: 'Open Library' },
    },
  }),
});
