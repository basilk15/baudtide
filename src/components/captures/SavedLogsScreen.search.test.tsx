// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedLog, SavedLogContent, SavedLogSearchResponse } from '../../lib/serial/serial';
import { SavedLogsScreen } from './SavedLogsScreen';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  search: vi.fn(),
  cancel: vi.fn(),
  read: vi.fn(),
  pending: vi.fn(),
  remove: vi.fn(),
  importBundle: vi.fn(),
  finishImport: vi.fn(),
}));

vi.mock('../../lib/serial/serial', async (original) => ({
  ...await original<typeof import('../../lib/serial/serial')>(),
  listNativeSavedLogs: api.list,
  searchNativeSavedLogs: api.search,
  cancelNativeSavedLogSearch: api.cancel,
  readNativeSavedLog: api.read,
  pendingCaptureBundleImports: api.pending,
  deleteNativeSavedLog: api.remove,
  importCaptureBundle: api.importBundle,
  finishCaptureBundleImport: api.finishImport,
}));

const capture: SavedLog = {
  path: '/logs/bench.log', fileName: 'bench.log', sessionName: 'Bench controller',
  sizeBytes: 256, modifiedAt: '2026-01-01T00:00:00.000Z', state: 'saved', metadataAvailable: false,
};
const imported: SavedLog = {
  ...capture, path: '/logs/bench-probe.log', fileName: 'bench-probe.log', sessionName: 'Bench probe',
};
const active: SavedLog = { ...capture, state: 'capturing' };
const completed: SavedLog = { ...capture, state: 'disconnected' };
const otherActive: SavedLog = { ...active, path: '/logs/sensor.log', fileName: 'sensor.log', sessionName: 'Sensor' };

function previewPage(page: number, text: string): SavedLogContent {
  const pageSize = 1_000_000;
  const totalBytes = 2_400_000;
  return {
    path: capture.path, text, truncated: true,
    preview: { page, pageSize, totalBytes, startByte: Math.max(0, page * pageSize - 255), endByte: Math.min(totalBytes, (page + 1) * pageSize) },
  };
}

function matches(logs: SavedLog[], fullSearch: boolean): SavedLogSearchResponse {
  return {
    results: logs.map((log) => ({ log, metadataMatch: true, contentMatchCount: 0, contentMatches: [], contentSearchTruncated: false })),
    fullSearch, scannedLogCount: logs.length, scannedBytes: 256, truncated: false,
    resultLimitReached: false, resultLimit: 100, indexedLogCount: 0, indexRebuiltLogCount: 0,
    indexFallbackLogCount: 0, indexUpdateLimited: false,
    perLogByteLimit: fullSearch ? null : 256 * 1024,
    totalByteLimit: fullSearch ? null : 4 * 1024 * 1024,
  };
}

describe('saved log search freshness', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    localStorage.clear();
    api.pending.mockResolvedValue([]);
    api.cancel.mockResolvedValue(undefined);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    localStorage.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  function render(activeLogPath?: string) {
    return act(async () => root.render(
      <SavedLogsScreen nativeEnabled activeLogPath={activeLogPath} onRequestConnection={() => {}} onReconnectWithSettings={() => {}} onOpenInVisualize={() => {}} />,
    ));
  }

  function button(label: string) {
    return [...host.querySelectorAll('button')].find((candidate) => candidate.textContent?.trim() === label)!;
  }

  function visibleCaptures() {
    return [...host.querySelectorAll('[role="listitem"] .sd-saved-log-name strong')].map((name) => name.textContent);
  }

  it('keeps search and saved views available when the library is empty', async () => {
    api.list.mockResolvedValue([]);
    await render();
    const toggle = button('Search, filters and saved views');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[name="capture-search"]')).toBeNull();
    await act(async () => toggle.click());
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('[name="capture-search"]')).not.toBeNull();
    expect(button('Views')).toBeDefined();
    api.list.mockResolvedValue([capture]);
    await act(async () => button('Refresh').click());
    expect(host.contains(toggle)).toBe(false);
    expect(host.querySelector('[name="capture-search"]')).not.toBeNull();
  });

  async function enterBenchQuery(fullSearch = false, term = 'Bench') {
    const input = host.querySelector<HTMLInputElement>('[name="capture-search"]')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setValue.call(input, term);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      if (fullSearch) host.querySelector<HTMLInputElement>('.sd-saved-logs-search-scope input')!.click();
    });
    await act(async () => vi.advanceTimersByTimeAsync(250));
  }

  it('cancels a superseded quick scan and ignores its late response', async () => {
    api.list.mockResolvedValue([capture, otherActive]);
    let resolve!: (result: SavedLogSearchResponse) => void;
    api.search.mockReturnValueOnce(new Promise<SavedLogSearchResponse>(done => { resolve = done; }));
    await render();
    await enterBenchQuery();
    const id = api.search.mock.calls[0][2];
    const input = host.querySelector<HTMLInputElement>('[name="capture-search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(api.cancel).toHaveBeenCalledWith(id);
    await act(async () => resolve(matches([capture], false)));
    expect(visibleCaptures()).toEqual(['Bench controller', 'Sensor']);
  });

  it('preserves long records, Unicode and CRLF in the complete bounded preview', async () => {
    const text = 'a'.repeat(8191) + '\r\n' + '🌡️'.repeat(12000) + '\n' + 'tail\r\n'.repeat(2000);
    api.list.mockResolvedValue([capture]);
    api.read.mockResolvedValue({ path: capture.path, text, truncated: true });
    await render();
    await act(async () => button('Preview').click());
    const pre = host.querySelector('.sd-log-preview pre')!;
    expect(pre.textContent).toBe(text);
    expect(pre.children.length).toBeGreaterThan(1);
    expect(host.querySelector('.sd-log-preview-note')).not.toBeNull();
  });

  it('opens on a content hit, navigates in both directions and keeps the library search intact', async () => {
    const text = 'x'.repeat(8192) + '\r\nBENCH 1\rbench 2\nBench 3';
    const found = matches([capture], true);
    found.results[0].contentMatchCount = 3;
    api.list.mockResolvedValue([capture]);
    api.search.mockResolvedValue(found);
    api.read.mockResolvedValue({ path: capture.path, text, truncated: false });
    await render();
    await enterBenchQuery(true);
    const trigger = button('Preview');
    await act(async () => trigger.click());
    const dialog = host.querySelector('.sd-log-preview')!;
    const input = dialog.querySelector('input')!;
    const status = dialog.querySelector('[role="status"]')!;
    const key = (key: string, options: KeyboardEventInit = {}) => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
    });
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('Bench');
    expect(dialog.querySelector('mark')?.textContent).toBe('BENCH');
    expect(status.textContent).toBe('Line 2 · 1 of 3');
    await key('Enter', { shiftKey: true });
    expect(status.textContent).toBe('Line 4 · 3 of 3');
    await key('Enter');
    expect(status.textContent).toBe('Line 2 · 1 of 3');
    await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Next match"]')!.click());
    expect(status.textContent).toBe('Line 3 · 2 of 3');
    await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Match case"]')!.click());
    expect(status.textContent).toBe('Line 4 · 1 of 1');
    expect(dialog.querySelector('pre')!.textContent).toBe(text);
    const last = button('Copy preview');
    last.focus();
    await key('Tab');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close preview');
    await key('f', { ctrlKey: true });
    expect(document.activeElement).toBe(input);
    expect(input.selectionEnd).toBe(5);
    await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Clear preview search"]')!.click());
    expect(input.value).toBe('');
    expect(dialog.querySelector('mark')).toBeNull();
    await key('Escape');
    expect(host.querySelector('.sd-log-preview')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(host.querySelector<HTMLInputElement>('[name="capture-search"]')!.value).toBe('Bench');
    expect(api.search).toHaveBeenCalledTimes(1);
    expect(api.read).toHaveBeenCalledTimes(1);
  });

  it('limits find to the loaded preview and copies unmodified text even with a dense query', async () => {
    const text = 'a'.repeat(100_000) + '\r\n🌡️';
    const found = matches([capture], true);
    found.results[0].contentMatchCount = 1;
    api.list.mockResolvedValue([capture]);
    api.search.mockResolvedValue(found);
    api.read.mockResolvedValue({ path: capture.path, text, truncated: true });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await render();
    await enterBenchQuery(true);
    await act(async () => button('Preview').click());
    const dialog = host.querySelector('.sd-log-preview')!;
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe('No matches in preview');
    expect(dialog.querySelector<HTMLButtonElement>('[aria-label="Next match"]')!.disabled).toBe(true);
    const input = dialog.querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'a');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Previous match"]')!.click());
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe('Line 1 · 100000 of 100000');
    expect(dialog.querySelectorAll('mark')).toHaveLength(1);
    await act(async () => button('Copy preview').click());
    expect(writeText).toHaveBeenCalledWith(text);
    expect(api.search).toHaveBeenCalledTimes(1);
  });

  it('starts blank for metadata-only matches and hides find for empty captures', async () => {
    api.list.mockResolvedValue([capture]);
    api.search.mockResolvedValue(matches([capture], false));
    api.read.mockResolvedValueOnce({ path: capture.path, text: 'OK', truncated: false })
      .mockResolvedValueOnce({ path: capture.path, text: '', truncated: false });
    await render();
    await enterBenchQuery();
    await act(async () => button('Preview').click());
    expect(host.querySelector<HTMLInputElement>('.sd-log-preview input')!.value).toBe('');
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close preview"]')!.click());
    await act(async () => button('Preview').click());
    expect(host.querySelector('.bt-preview-find')).toBeNull();
    expect(host.querySelector('.sd-log-preview pre')?.textContent).toContain('not received any bytes');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close preview');
  });

  it('opens the page containing a complete UTF-8 search hit and carries local find settings between pages', async () => {
    const found = matches([capture], true);
    found.results[0].contentMatchCount = 2;
    found.results[0].contentMatches = [{ source: 'content', byteOffset: 999_998 }];
    api.list.mockResolvedValue([capture]);
    api.search.mockResolvedValue(found);
    api.read.mockResolvedValueOnce(previewPage(1, '🌡A\n🌡A'))
      .mockResolvedValueOnce(previewPage(2, '🌡a\r\n🌡A'))
      .mockResolvedValueOnce(previewPage(0, 'boot'));
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await render();
    await enterBenchQuery(true, '🌡A');
    await act(async () => button('Preview').click());
    expect(api.read).toHaveBeenCalledWith(capture.path, 1_000_002);
    const dialog = host.querySelector('.sd-log-preview')!;
    const click = (label: string) => act(async () => dialog.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click());
    const page = dialog.querySelector<HTMLInputElement>('.bt-preview-pages input')!;
    expect(page.value).toBe('2');
    await click('Match case');
    await click('Next match');
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe('Page line 2 · 2 of 2');
    await click('Next page');
    expect(api.read).toHaveBeenLastCalledWith(capture.path, 2_000_000);
    expect(page.value).toBe('3');
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe('Page line 2 · 1 of 1');
    await click('Next page');
    expect(api.read).toHaveBeenCalledTimes(2);
    await act(async () => button('Copy page').click());
    expect(writeText).toHaveBeenCalledWith('🌡a\r\n🌡A');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(page, '1');
      page.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Go').click());
    expect(api.read).toHaveBeenLastCalledWith(capture.path, 0);
    expect(dialog.querySelector('pre')?.textContent).toBe('boot');
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe('No matches on this page');
    expect(api.search).toHaveBeenCalledTimes(1);
  });

  it('keeps the current page on failure and ignores a pending read after closing and reopening', async () => {
    let finish!: (result: SavedLogContent) => void;
    api.list.mockResolvedValue([capture]);
    api.read.mockResolvedValueOnce(previewPage(0, 'boot'))
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockReturnValueOnce(new Promise<SavedLogContent>(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ path: capture.path, text: 'new capture', truncated: false });
    await render();
    await act(async () => button('Preview').click());
    const last = host.querySelector<HTMLButtonElement>('[aria-label="Last page"]')!;
    await act(async () => last.click());
    expect(host.querySelector('.sd-log-preview [role="alert"]')?.textContent).toContain('try again');
    expect(host.querySelector('.sd-log-preview pre')?.textContent).toBe('boot');
    await act(async () => last.click());
    expect(host.querySelector('.sd-log-preview [role="alert"]')).toBeNull();
    await act(async () => last.click());
    expect(api.read).toHaveBeenCalledTimes(3);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close preview"]')!.click());
    await act(async () => button('Preview').click());
    await act(async () => finish(previewPage(2, 'late result')));
    expect(host.querySelector('.sd-log-preview pre')?.textContent).toBe('new capture');
    expect(host.querySelector('.bt-preview-pages')).toBeNull();
  });

  it('reruns an unchanged quick search on Refresh', async () => {
    api.list.mockResolvedValue([capture]);
    api.search.mockResolvedValue(matches([capture], false));
    await render();
    await enterBenchQuery();
    expect(visibleCaptures()).toEqual(['Bench controller']);

    api.list.mockResolvedValue([capture, imported]);
    api.search.mockResolvedValue(matches([capture, imported], false));
    await act(async () => button('Refresh').click());
    await act(async () => vi.advanceTimersByTimeAsync(250));

    expect(visibleCaptures()).toEqual(['Bench controller', 'Bench probe']);
    expect(api.search).toHaveBeenLastCalledWith('Bench', false, expect.stringMatching(/^quick-search-/));
    expect(api.search.mock.calls[0][2]).not.toBe(api.search.mock.calls[1][2]);
  });

  it('includes a newly imported match in the current complete search', async () => {
    api.list.mockResolvedValue([capture]);
    api.search.mockResolvedValue(matches([capture], true));
    await render();
    await enterBenchQuery(true);
    expect(visibleCaptures()).toEqual(['Bench controller']);

    api.list.mockResolvedValue([capture, imported]);
    api.search.mockResolvedValue(matches([capture, imported], true));
    api.importBundle.mockResolvedValue({
      id: 'bbcd04f3-42f3-4db9-9412-a775e89631bc', capturePath: imported.path,
      metadata: { name: imported.sessionName, notes: [], decoder: null },
    });
    api.finishImport.mockResolvedValue(undefined);
    await act(async () => button('Import bundle').click());
    await act(async () => vi.advanceTimersByTimeAsync(250));

    expect(visibleCaptures()).toEqual(['Bench controller', 'Bench probe']);
    expect(api.search).toHaveBeenLastCalledWith('Bench', true, expect.any(String));
  });

  it('updates a matching capture after polling without restarting a complete search', async () => {
    api.list.mockResolvedValue([active, otherActive]);
    api.search.mockResolvedValue(matches([active], true));
    await render(otherActive.path);
    await enterBenchQuery(true);
    expect(button('Export bundle').disabled).toBe(true);

    api.list.mockResolvedValue([completed, otherActive]);
    await act(async () => vi.advanceTimersByTimeAsync(4_000));

    expect(visibleCaptures()).toEqual(['Bench controller']);
    expect(button('Export bundle').disabled).toBe(false);
    expect(api.search).toHaveBeenCalledTimes(1);
  });

  it('uses the newer search metadata when an earlier listing finishes late', async () => {
    let finishListing!: (logs: SavedLog[]) => void;
    api.list.mockReturnValueOnce(new Promise<SavedLog[]>((resolve) => { finishListing = resolve; }));
    api.search.mockResolvedValue(matches([completed], true));
    api.remove.mockResolvedValue(undefined);
    await render(otherActive.path);
    await enterBenchQuery(true);
    await act(async () => finishListing([active, otherActive]));

    const deleteButton = host.querySelector<HTMLButtonElement>('[aria-label="Delete bench.log"]')!;
    expect(deleteButton.disabled).toBe(false);
    await act(async () => deleteButton.click());
    expect(button('Delete log').disabled).toBe(false);
    await act(async () => button('Delete log').click());
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(api.remove).toHaveBeenCalledWith(capture.path);
  });

  it('keeps the latest polling metadata when an earlier poll finishes afterward', async () => {
    api.list.mockResolvedValue([active, otherActive]);
    api.search.mockResolvedValue(matches([active], true));
    await render(otherActive.path);
    await enterBenchQuery(true);

    let finishEarlierPoll!: (logs: SavedLog[]) => void;
    api.list
      .mockReturnValueOnce(new Promise<SavedLog[]>((resolve) => { finishEarlierPoll = resolve; }))
      .mockResolvedValueOnce([completed, otherActive]);
    await act(async () => vi.advanceTimersByTimeAsync(4_000));
    expect(button('Export bundle').disabled).toBe(false);

    await act(async () => finishEarlierPoll([active, otherActive]));
    expect(button('Export bundle').disabled).toBe(false);
  });
});
