import { describe as group, expect, it } from 'vitest';
import { buildSnapshot, formatArgs, fromConsoleApi, fromException, fromHar, maskHeaders, maskUrl, summaryMarkdown, toHar, type HarEntry } from '../devsnap';

const har = (over: Partial<HarEntry> & { url?: string; status?: number; at?: number } = {}): HarEntry => ({
  startedDateTime: new Date(over.at ?? 1000).toISOString(),
  time: 120,
  request: { method: 'GET', url: over.url ?? 'https://app.test/api/items', headers: [{ name: 'Accept', value: 'application/json' }, { name: 'Authorization', value: 'Bearer abc' }] },
  response: { status: over.status ?? 200, statusText: over.status === 500 ? 'Internal Server Error' : 'OK', headers: [{ name: 'Set-Cookie', value: 'sid=1' }, { name: 'Content-Type', value: 'application/json' }], content: { mimeType: 'application/json' }, _transferSize: 512 },
  _resourceType: 'fetch',
  ...over,
});

group('masking', () => {
  it('drops cookies and auth headers, keeps the rest', () => {
    expect(maskHeaders([{ name: 'Authorization', value: 'Bearer x' }, { name: 'cookie', value: 'a=b' }, { name: 'Accept', value: '*/*' }])).toEqual([['Accept', '*/*']]);
  });
  it('masks secret-looking query values and tokens in URLs', () => {
    expect(maskUrl('https://a.test/cb?code=xyz&page=2&access_token=t0k3n')).toBe('https://a.test/cb?code=****&page=2&access_token=****');
    expect(maskUrl('https://a.test/x?id=7')).toBe('https://a.test/x?id=7');
  });
});

group('console', () => {
  it('formats arguments like DevTools: substitutions, %c dropped, objects previewed', () => {
    expect(formatArgs([{ type: 'string', value: '%cSaved %d items for %s' }, { type: 'string', value: 'color:red' }, { type: 'number', value: 3.7 }, { type: 'string', value: 'Jane' }])).toBe('Saved 3 items for Jane');
    expect(formatArgs([{ type: 'string', value: 'user' }, { type: 'object', description: 'Object', preview: { properties: [{ name: 'id', value: '7', type: 'number' }, { name: 'name', value: 'Jo', type: 'string' }] } }])).toBe("user {id: 7, name: 'Jo'}");
  });
  it('console.error keeps its source and stack', () => {
    const e = fromConsoleApi({ type: 'error', timestamp: 5, args: [{ type: 'string', value: 'Save failed' }], stackTrace: { callFrames: [{ functionName: 'save', url: 'https://app.test/app.js', lineNumber: 41, columnNumber: 9 }] } });
    expect(e).toMatchObject({ level: 'error', text: 'Save failed', source: 'https://app.test/app.js:42:10' });
    expect(e.stack).toContain('at save (https://app.test/app.js:42:10)');
  });
  it('uncaught errors read like Chrome’s', () => {
    const e = fromException({ timestamp: 9, exceptionDetails: { text: 'Uncaught', url: 'https://app.test/app.js', lineNumber: 0, columnNumber: 4, exception: { type: 'object', subtype: 'error', description: "TypeError: Cannot read properties of undefined (reading 'id')\n    at render (https://app.test/app.js:1:5)" } } });
    expect(e.text).toBe("Uncaught TypeError: Cannot read properties of undefined (reading 'id')");
    expect(e.stack).toBe('    at render (https://app.test/app.js:1:5)');
  });
});

group('snapshot', () => {
  it('is cut at the capture moment, counts errors and failed requests, masks secrets', () => {
    const s = buildSnapshot(
      2000,
      'https://app.test/?token=abc',
      [
        { level: 'error', text: 'Boom with key sk-ant-abcdefghijklmnopqrstuvwxyz', at: 1500 },
        { level: 'warn', text: 'later', at: 3000 },
      ],
      [har({ at: 1000 }), har({ at: 1200, status: 500, url: 'https://app.test/api/save' }), har({ at: 2500 })],
    );
    expect(s.console).toHaveLength(1);
    expect(s.console[0]!.text).toBe('Boom with key ****');
    expect(s.network).toHaveLength(2);
    expect(s.counts).toEqual({ errors: 1, warnings: 0, failed: 1 });
    expect(s.pageUrl).toBe('https://app.test/?token=****');
    expect(s.network[0]!.reqHeaders).toEqual([['Accept', 'application/json']]);
    expect(summaryMarkdown(s)).toBe('### Console errors (1)\n```\nBoom with key ****\n```\n### Failed requests (1)\n- `GET /api/save` → **500** Internal Server Error');
  });
  it('exports a HAR that keeps what was captured', () => {
    const s = buildSnapshot(9e12, 'https://app.test/', [], fromHarInput());
    const out = toHar(s) as { log: { version: string; entries: { request: { url: string }; response: { status: number } }[] } };
    expect(out.log.version).toBe('1.2');
    expect(out.log.entries.map((e) => [e.request.url, e.response.status])).toEqual([['https://app.test/api/items', 200]]);
  });
  it('failed requests (no response) count as failed', () => {
    expect(fromHar([har({ status: 0, response: { status: 0, statusText: '', headers: [], _error: 'net::ERR_CONNECTION_REFUSED' } })], 9e12)[0]).toMatchObject({ status: 0, error: 'net::ERR_CONNECTION_REFUSED' });
  });
});

function fromHarInput() {
  return [har()];
}
