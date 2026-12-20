// The playground: a miniature Prism on a made-up app. Freeze, select, thumbnail, editor with the
// console + network snapshot taken at the moment of capture. No libraries.

(() => {
  const $ = (id) => document.getElementById(id);
  const win = $('window');
  if (!win) return;

  const viewport = $('viewport');
  const app = $('app');
  const overlay = $('overlay');
  const sel = $('sel');
  const size = $('size');
  const thumb = $('thumb');
  const editor = $('editor');
  const toast = $('toast');
  const note = $('play-note');

  // ── the app's own "runtime": what DevTools would be holding ────────────────
  const t0 = Date.now();
  const log = [
    { level: 'log', text: 'Invoices loaded: 6 rows', src: 'app.js:12', at: t0 - 4200 },
    { level: 'warn', text: 'Deprecated: invoice.total() will be removed in v4, use invoice.amount', src: 'app.js:13', at: t0 - 4100 },
  ];
  const net = [
    { name: 'invoices', url: '/api/invoices?month=2026-12', status: 200, type: 'fetch', ms: 184, size: '3.4 kB', start: 0.05, body: '{\n  "invoices": [\n    { "id": "INV-2041", "amount": 4200, "status": "due" }\n  ],\n  "total": 128\n}' },
    { name: 'me', url: '/api/me', status: 200, type: 'fetch', ms: 92, size: '612 B', start: 0.12, body: '{\n  "name": "Jane Cooper",\n  "role": "finance"\n}' },
    { name: 'app-4f2c1.js', url: '/assets/app-4f2c1.js', status: 200, type: 'script', ms: 112, size: '184 kB', start: 0.02 },
  ];
  let paid = false;

  $('pay').addEventListener('click', () => {
    if (paid) return;
    paid = true;
    toast.hidden = false;
    const at = Date.now();
    net.push({ name: 'charge?invoice=INV-2041', url: '/api/payments/charge?invoice=INV-2041', status: 404, type: 'fetch', ms: 61, size: '233 B', start: 0.86, body: '{\n  "error": "route_not_found",\n  "message": "No handler for GET /api/payments/charge"\n}' });
    log.push({ level: 'error', text: "Payment failed {invoice: 'INV-2041', status: 404, retry: false}", src: 'pay.js:41', at, stack: '    at payInvoice (pay.js:41:13)\n    at HTMLButtonElement.onClick (pay.js:22:5)' });
    log.push({ level: 'error', text: "Uncaught TypeError: Cannot read properties of undefined (reading 'confirm')", src: 'pay.js:44', at: at + 3, stack: '    at confirmIntent (pay.js:44:18)\n    at pay.js:41:30' });
    done('pay');
    say('The payment failed. Now capture it: press Alt Shift S, or the Prism button.');
  });

  // ── guide ──────────────────────────────────────────────────────────────────
  const tasks = [...document.querySelectorAll('#tasks li')];
  const done = (task) => {
    const li = tasks.find((l) => l.dataset.task === task);
    if (li && !li.classList.contains('done')) li.classList.add('done');
    const next = tasks.find((l) => !l.classList.contains('done'));
    tasks.forEach((l) => l.classList.toggle('next', l === next));
  };
  done('');
  const say = (text) => (note.textContent = text);

  // ── capture: freeze, dim, drag ─────────────────────────────────────────────
  let frozen = null; // a copy of the app at the moment of capture
  let snapshot = null; // console + network at that moment
  let drag = null;

  function openOverlay() {
    if (!overlay.hidden || !editor.hidden) return;
    thumb.hidden = true;
    frozen = app.cloneNode(true);
    frozen.removeAttribute('id');
    frozen.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    snapshot = { console: log.map((x) => ({ ...x })), network: net.map((x) => ({ ...x })) };
    overlay.hidden = false;
    sel.hidden = true;
    overlay.focus({ preventScroll: true });
    say('Frozen. Drag over the part you want, or press Enter for the whole page.');
  }

  const rel = (e) => {
    const r = viewport.getBoundingClientRect();
    return { x: Math.max(0, Math.min(r.width, e.clientX - r.left)), y: Math.max(0, Math.min(r.height, e.clientY - r.top)) };
  };
  const box = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  const draw = (b) => {
    Object.assign(sel.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
    sel.hidden = false;
    size.textContent = `${Math.round(b.w * 2)} × ${Math.round(b.h * 2)}`;
  };

  overlay.addEventListener('pointerdown', (e) => {
    overlay.setPointerCapture(e.pointerId);
    drag = { a: rel(e) };
  });
  overlay.addEventListener('pointermove', (e) => drag && draw(box(drag.a, rel(e))));
  overlay.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const b = box(drag.a, rel(e));
    drag = null;
    // A click (no drag) takes the whole page, like Enter.
    capture(b.w < 12 || b.h < 12 ? full() : b);
  });

  const full = () => {
    const r = viewport.getBoundingClientRect();
    return { x: 0, y: 0, w: r.width, h: r.height };
  };

  function capture(b) {
    overlay.hidden = true;
    region = b;
    // The thumbnail shows the selected part of the frozen copy.
    const img = $('thumb-img');
    img.replaceChildren(crop(frozen, b, img.clientWidth || 220, 124));
    const errors = snapshot.console.filter((c) => c.level === 'error').length;
    const failed = snapshot.network.filter((n) => n.status >= 400).length;
    const bad = [errors && `${errors} error${errors === 1 ? '' : 's'}`, failed && `${failed} failed`].filter(Boolean).join(' · ');
    $('thumb-dev').textContent = `Console + network${bad ? ` · ${bad}` : ' kept'}`;
    $('thumb-dev').className = bad ? 'bad' : '';
    thumb.hidden = false;
    thumb.classList.remove('in');
    void thumb.offsetWidth;
    thumb.classList.add('in');
    done('capture');
    say(paid ? 'Captured, with the console and network from that moment. Click Edit.' : 'Captured. Nothing had failed yet, so the snapshot is clean. Try Pay selected, then capture again.');
  }

  let region = null;

  // A frozen copy cropped to `b` (viewport px), scaled to fit w × h.
  function crop(source, b, w, h) {
    const holder = document.createElement('div');
    holder.className = 'crop';
    const s = Math.min(w / b.w, h / b.h);
    holder.style.width = `${b.w * s}px`;
    holder.style.height = `${b.h * s}px`;
    const copy = source.cloneNode(true);
    copy.style.width = `${viewport.clientWidth}px`;
    copy.style.height = `${viewport.clientHeight}px`;
    copy.style.transform = `scale(${s}) translate(${-b.x}px, ${-b.y}px)`;
    copy.style.transformOrigin = '0 0';
    holder.append(copy);
    return holder;
  }

  $('prism-btn').addEventListener('click', openOverlay);
  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.shiftKey && e.code === 'KeyS') {
      const r = win.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) return; // only while the demo is on screen
      e.preventDefault();
      return openOverlay();
    }
    if (!overlay.hidden) {
      // The overlay owns the keys while it's open (Enter must not also press a focused button).
      if (e.key === 'Escape' || e.key === 'Enter') e.preventDefault();
      if (e.key === 'Escape') {
        overlay.hidden = true;
        say('Cancelled. Press Alt Shift S to try again.');
      }
      if (e.key === 'Enter') capture(full());
      return;
    }
    if (!thumb.hidden && (e.key === 'e' || e.key === 'E') && !(e.target instanceof HTMLElement && e.target.isContentEditable)) openEditor();
    if (!editor.hidden && e.key === 'Escape') closeEditor();
  });

  // ── thumbnail ──────────────────────────────────────────────────────────────
  $('thumb-copy').addEventListener('click', () => {
    $('thumb-copy').textContent = 'Copied';
    setTimeout(() => ($('thumb-copy').textContent = 'Copy'), 1200);
  });
  $('thumb-edit').addEventListener('click', openEditor);

  // ── editor + drawer ────────────────────────────────────────────────────────
  function openEditor() {
    if (!region) return;
    thumb.hidden = true;
    editor.hidden = false;
    const stage = $('ed-shot');
    const r = stage.parentElement.getBoundingClientRect();
    const shot = crop(frozen, region, r.width - 40, r.height - 28);
    // Edit text: amounts in the screenshot can be changed in place.
    shot.querySelectorAll('.amt, .app-stats b').forEach((el) => {
      el.contentEditable = 'true';
      el.spellcheck = false;
      el.addEventListener('input', () => done('retext'), { once: true });
      el.addEventListener('focus', () => say('Type a new amount. In Prism it’s drawn at the same size, weight and colour.'));
    });
    stage.replaceChildren(shot);
    const errors = snapshot.console.filter((c) => c.level === 'error').length;
    const failed = snapshot.network.filter((n) => n.status >= 400).length;
    $('ed-badge').textContent = errors || failed ? [errors && `${errors} errors`, failed && `${failed} failed`].filter(Boolean).join(' · ') : 'Console · Network';
    $('ed-badge').classList.toggle('bad', !!(errors || failed));
    $('n-console').textContent = errors ? `${errors} ✕` : String(snapshot.console.length);
    $('n-console').className = errors ? 'bad' : '';
    $('n-network').textContent = failed ? `${failed} failed` : String(snapshot.network.length);
    $('n-network').className = failed ? 'bad' : '';
    renderConsole();
    renderNetwork();
    tab(failed ? 'network' : 'console');
    done('edit');
    say(failed ? 'This is what the page was doing when you captured it. Click the red request.' : 'The editor. Capture after a failed payment to see errors here.');
  }

  function closeEditor() {
    editor.hidden = true;
    say('Your capture is in the Library. Start over to try again.');
  }
  $('ed-back').addEventListener('click', closeEditor);
  $('ed-badge').addEventListener('click', () => $('drawer').classList.toggle('closed'));

  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const ago = (t) => {
    const s = (Date.now() - t) / 1000;
    return s < 1 ? 'at capture' : `${s.toFixed(1)} s before`;
  };

  function renderConsole() {
    const list = document.createElement('ol');
    list.className = 'c-list';
    for (const c of snapshot.console) {
      const li = document.createElement('li');
      li.className = c.level;
      li.innerHTML = `<button type="button" ${c.stack ? '' : 'disabled'}><span class="lv">${c.level === 'error' ? '✕' : c.level === 'warn' ? '⚠' : ''}</span><span class="msg">${esc(c.text)}</span><span class="src">${c.src}</span></button>${c.stack ? `<pre hidden>${esc(c.stack)}</pre>` : ''}`;
      li.querySelector('button').addEventListener('click', () => {
        const pre = li.querySelector('pre');
        if (pre) pre.hidden = !pre.hidden;
      });
      list.append(li);
    }
    $('dr-console').replaceChildren(list);
  }

  function renderNetwork() {
    const wrap = document.createElement('div');
    wrap.className = 'n-wrap';
    const table = document.createElement('div');
    table.className = 'n-table';
    table.innerHTML = '<div class="n-r n-th"><span>Name</span><span>Status</span><span>Type</span><span>Time</span><span>Waterfall</span></div>';
    const detail = document.createElement('div');
    detail.className = 'n-detail';
    detail.hidden = true;
    for (const n of snapshot.network) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `n-r${n.status >= 400 ? ' fail' : ''}`;
      row.innerHTML = `<span>${esc(n.name)}</span><span>${n.status}</span><span>${n.type}</span><span>${n.ms} ms</span><span class="wf"><i style="left:${n.start * 100}%;width:${Math.max(3, n.ms / 12)}%"></i></span>`;
      row.addEventListener('click', () => {
        table.querySelectorAll('.n-r').forEach((r) => r.classList.remove('on'));
        row.classList.add('on');
        detail.hidden = false;
        detail.innerHTML = `<div class="n-dh"><b>${esc(n.url)}</b><span class="${n.status >= 400 ? 'bad' : ''}">${n.status} ${n.status >= 400 ? 'Not Found' : 'OK'}</span></div><pre>${n.body ? esc(n.body) : '(no body kept for scripts and images)'}</pre><p>Cookies and authorization headers are never stored.</p>`;
        if (n.status >= 400) {
          done('inspect');
          say('That’s the bug: a 404 from the payment service. Copy for issue puts all of it on your clipboard.');
        }
      });
      table.append(row);
    }
    wrap.append(table, detail);
    $('dr-network').replaceChildren(wrap);
  }

  function tab(which) {
    document.querySelectorAll('.dr-tabs [role="tab"]').forEach((b) => {
      const on = b.dataset.tab === which;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
    $('dr-console').hidden = which !== 'console';
    $('dr-network').hidden = which !== 'network';
  }
  document.querySelectorAll('.dr-tabs [role="tab"]').forEach((b) => b.addEventListener('click', () => tab(b.dataset.tab)));

  // Copy for issue: the real thing, as Markdown.
  $('copy-issue').addEventListener('click', async () => {
    const errors = snapshot.console.filter((c) => c.level === 'error');
    const failed = snapshot.network.filter((n) => n.status >= 400);
    const md = [
      ...(errors.length ? [`### Console errors (${errors.length})`, '```', ...errors.map((e) => `${e.text}  (${e.src})`), '```'] : []),
      ...(failed.length ? [`### Failed requests (${failed.length})`, ...failed.map((n) => `- \`GET ${n.url}\` → **${n.status}** Not Found`)] : []),
    ].join('\n') || 'No console errors or failed requests.';
    try {
      await navigator.clipboard.writeText(md);
      $('copy-issue').textContent = 'Copied';
      say('Copied as Markdown. Paste it into any issue tracker to see.');
    } catch {
      $('copy-issue').textContent = 'Copy blocked';
    }
    setTimeout(() => ($('copy-issue').textContent = 'Copy for issue'), 1600);
  });

  // ── start over ─────────────────────────────────────────────────────────────
  $('reset').addEventListener('click', () => {
    paid = false;
    toast.hidden = true;
    log.splice(2);
    net.splice(3);
    overlay.hidden = thumb.hidden = editor.hidden = true;
    region = frozen = snapshot = null;
    tasks.forEach((l) => l.classList.remove('done'));
    done('');
    say('');
  });
})();
