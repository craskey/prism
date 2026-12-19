// Injected into every reachable iframe while element mode is active; answers point queries from the parent.

import { listen } from '@/lib/probe';

declare global {
  interface Window {
    __prismProbe?: boolean;
  }
}

export default defineUnlistedScript(() => {
  if (window.top === window || window.__prismProbe) return;
  window.__prismProbe = true;
  listen(true);
});
