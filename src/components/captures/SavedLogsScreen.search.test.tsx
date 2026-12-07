// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedLog, SavedLogMatchContext, SavedLogSearchResponse } from '../../lib/serial/serial';
import { SavedLogsScreen } from './SavedLogsScreen';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  search: vi.fn(),
  readMatch: vi.fn(),
  pending: vi.fn(),
  remove: vi.fn(),
  importBundle: vi.fn(),
  finishImport: vi.fn(),
}));

vi.mock('../../lib/serial/serial', async (original) => ({
  ...await original<typeof import('../../lib/serial/serial')>(),
  listNativeSavedLogs: api.list,
  searchNativeSavedLogs: api.search,
  readNativeSavedLogMatchContext: api.readMatch,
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

function contentMatches(...offsets: number[]): SavedLogSearchResponse {
  const response = matches([capture], true);
  response.results[0].contentMatchCount = 5;
  response.results[0].contentMatches = offsets.map(byteOffset => ({ source: 'content', byteOffset, snippet: 'BENCH controller' }));
  return response;
}

describe('saved log search freshness', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    localStorage.clear();
    api.pending.mockResolvedValue([]);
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

  function installDialog() {
    const prototype = HTMLDialogElement.prototype;
    const methods = Object.getOwnPropertyDescriptors(prototype);
    Object.defineProperties(prototype, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
    return () => {
      for (const method of ['showModal', 'close']) {
        Reflect.deleteProperty(prototype, method);
        if (methods[method]) Object.defineProperty(prototype, method, methods[method]);
      }
    };
  }

  it('opens content matches at their byte offsets and ignores late excerpts when stepping', async () => {
    const restoreDialog = installDialog();
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const context = { before: 'prior\r\n', matched: 'BENCH', after: '\r\nafter', hasEarlierBytes: true, hasLaterBytes: true };
    let finishFirst!: (value: SavedLogMatchContext) => void;
    api.list.mockResolvedValue([capture]);
    api.search.mockResolvedValue(contentMatches(1_234_567, 1_234_807));
    api.readMatch
      .mockReturnValueOnce(new Promise<SavedLogMatchContext>((resolve) => { finishFirst = resolve; }))
      .mockResolvedValueOnce(context);
    try {
      await render();
      await enterBenchQuery(true);
      const trigger = button('Inspect matches');
      expect(trigger).toBeDefined();
      await act(async () => trigger.click());
      const dialog = host.querySelector('dialog[open]')!;
      const next = dialog.querySelector<HTMLButtonElement>('[aria-label="Next match"]')!;
      expect(api.readMatch).toHaveBeenCalledWith(capture.path, 'Bench', 1_234_567);
      expect(dialog.textContent).toContain('5 found in searched data');
      await act(async () => next.click());
      expect(api.readMatch).toHaveBeenLastCalledWith(capture.path, 'Bench', 1_234_807);
      expect(next.getAttribute('aria-disabled')).toBe('true');
      await act(async () => finishFirst({ ...context, matched: 'Bench' }));
      expect(dialog.querySelector('pre mark')?.textContent).toBe('BENCH');
      await act(async () => button('Copy excerpt').click());
      expect(writeText).toHaveBeenCalledWith('prior\r\nBENCH\r\nafter');
      await act(async () => dialog.dispatchEvent(new Event('cancel', { cancelable: true })));
      expect(host.querySelector('dialog')).toBeNull();
      expect(document.activeElement).toBe(trigger);
    } finally {
      restoreDialog();
      Reflect.deleteProperty(navigator, 'clipboard');
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    }
  });

  it('reruns a stale match search and returns focus to the query', async () => {
    const restoreDialog = installDialog();
    api.list.mockResolvedValue([capture]);
    api.search.mockResolvedValueOnce(contentMatches(0)).mockResolvedValueOnce(matches([capture], true));
    api.readMatch.mockRejectedValue(new Error('This match is no longer at that offset.'));
    try {
      await render();
      await enterBenchQuery(true);
      await act(async () => button('Inspect match').click());
      expect(host.querySelector('dialog [role="alert"]')?.textContent).toContain('no longer at that offset');
      expect(api.readMatch).toHaveBeenCalledWith(capture.path, 'Bench', 0);
      await act(async () => button('Refresh search').click());
      await act(async () => vi.advanceTimersByTimeAsync(250));
      expect(api.search).toHaveBeenCalledTimes(2);
      expect(document.activeElement).toBe(host.querySelector('[name="capture-search"]'));
      expect(host.querySelector('dialog')).toBeNull();
      expect(button('Inspect match')).toBeUndefined();
    } finally {
      restoreDialog();
    }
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
    expect(api.search).toHaveBeenLastCalledWith('Bench', false, undefined);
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
