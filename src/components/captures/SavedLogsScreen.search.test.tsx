// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedLog, SavedLogSearchResponse } from '../../lib/serial/serial';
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

  async function enterBenchQuery(fullSearch = false) {
    const input = host.querySelector<HTMLInputElement>('[name="capture-search"]')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setValue.call(input, 'Bench');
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
