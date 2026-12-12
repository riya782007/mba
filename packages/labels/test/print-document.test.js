import { expect, it, vi } from 'vitest';
import { printDocument } from '../src/printing';
function fixture() {
  const listeners = new Map();
  const content = {
    textContent: 'BALI receipt',
    children: [{}],
    contains: () => false,
  };
  const body = [],
    head = [];
  const clone = {
    textContent: content.textContent,
    style: {},
    querySelector: () => null,
  };
  const doc = {
    open: vi.fn(),
    write: vi.fn(),
    close: vi.fn(),
    head: { appendChild: (el) => head.push(el) },
    body: { appendChild: (el) => body.push(el) },
    fonts: { ready: Promise.resolve() },
    querySelectorAll: () => [],
    getElementById: () => clone,
    importNode: () => clone,
    createElement: (tag) => ({ tagName: tag.toUpperCase() }),
  };
  const win = {
    focus: vi.fn(),
    print: vi.fn(),
    addEventListener: (event, fn) => listeners.set(event, fn),
  };
  const host = {
    style: {},
    contentDocument: doc,
    contentWindow: win,
    remove: vi.fn(),
  };
  const source = {
    getElementById: () => content,
    createElement: () => host,
    body: { appendChild: vi.fn() },
    querySelectorAll: () => [],
    baseURI: 'https://shop.example/',
  };
  return { source, host, win, content, clone, body, head, listeners, doc };
}
it('copies only printable content into a separate document and keeps it until afterprint', async () => {
  const x = fixture(),
    done = vi.fn();
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  await printDocument(x.source, async () => {}, done);
  expect(x.doc.open).toHaveBeenCalledOnce();
  expect(x.doc.write).toHaveBeenCalledWith(
    '<!doctype html><html><head></head><body></body></html>',
  );
  expect(x.doc.close).toHaveBeenCalledOnce();
  x.content.textContent = '';
  expect(x.body).toEqual([x.clone]);
  expect(x.clone.textContent).toBe('BALI receipt');
  expect(x.clone.style.cssText).toContain('display:block!important');
  expect(x.win.print).toHaveBeenCalledOnce();
  expect(x.host.remove).not.toHaveBeenCalled();
  x.listeners.get('afterprint')();
  expect(done).not.toHaveBeenCalled();
  expect(x.host.remove).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1500);
  expect(done).toHaveBeenCalledOnce();
  expect(x.host.remove).not.toHaveBeenCalled();
  vi.advanceTimersByTime(6e4);
  expect(x.host.remove).toHaveBeenCalledOnce();
  vi.useRealTimers();
});
it('does not print empty content or an effect cancelled while assets were loading', async () => {
  const x = fixture();
  x.content.textContent = '';
  await expect(printDocument(x.source, async () => {})).rejects.toThrow(
    'No printable',
  );
  expect(x.win.print).not.toHaveBeenCalled();
  x.content.textContent = 'BALI';
  await printDocument(
    x.source,
    async () => {},
    () => {},
    () => true,
  );
  expect(x.win.print).not.toHaveBeenCalled();
  expect(x.host.remove).toHaveBeenCalledOnce();
});
it('reports a failed print rather than leaving a hidden document mounted', async () => {
  const x = fixture();
  x.win.print.mockImplementation(() => {
    throw new Error('Print unavailable');
  });
  await expect(printDocument(x.source, async () => {})).rejects.toThrow(
    'Print unavailable',
  );
  expect(x.host.remove).toHaveBeenCalledOnce();
});
