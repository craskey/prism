import { describe, expect, it } from 'vitest';
import { blockedReason, failureText } from '../blocked';

describe('blockedReason', () => {
  it('names the pages Chrome keeps extensions out of', () => {
    expect(blockedReason('https://chromewebstore.google.com/detail/x/abc')).toMatch(/Chrome Web Store/);
    expect(blockedReason('https://chrome.google.com/webstore/detail/x')).toMatch(/Chrome Web Store/);
    expect(blockedReason('chrome://settings')).toMatch(/browser pages/);
    expect(blockedReason('chrome-extension://abc/library.html')).toMatch(/browser pages/);
    expect(blockedReason('edge://newtab')).toMatch(/browser pages/);
  });
  it('lets websites and files through', () => {
    expect(blockedReason('https://example.com/')).toBeNull();
    expect(blockedReason('http://localhost:5174/')).toBeNull();
    expect(blockedReason('file:///Users/me/a.html')).toBeNull();
    expect(blockedReason(undefined)).toBeNull();
  });
});

describe('failureText', () => {
  it('reads the reason from the error when the address is unknown', () => {
    expect(failureText(undefined, 'Error: The extensions gallery cannot be scripted.')).toMatch(/Chrome Web Store/);
    expect(failureText(undefined, 'Error: Cannot access a chrome:// URL')).toMatch(/browser pages/);
  });
  it('tells you how to allow files', () => {
    expect(failureText('file:///a.html', 'Error: Cannot access contents of url "file:///a.html"')).toMatch(/Allow access to file URLs/);
  });
  it('always says something', () => {
    expect(failureText('https://example.com/', 'Error: something odd')).toMatch(/couldn't capture this page/);
  });
});
