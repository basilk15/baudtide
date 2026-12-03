// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TelemetryAnalysisWorkspace, type TelemetryAnalysisWorkspaceProps } from './TelemetryAnalysisWorkspace';
import { appendNativeTelemetryExport, beginNativeTelemetryExport, finishNativeTelemetryExport, listNativeSavedLogs, type SavedLog } from '../../lib/serial/serial';
import { analyzeNativeCapture, CaptureAnalysisIndex, type CapturePageStore } from '../../lib/captures/captureAnalysis';
import { storeAnalysisWorkspaces, type SavedAnalysisWorkspace } from '../../lib/workspaces/analysisWorkspaces';
import { TelemetrySessionStore } from '../../lib/telemetry/telemetry';
import type { TelemetryDecoderProfile } from '../../lib/telemetry/telemetryDecoders';

vi.mock('../../lib/serial/serial', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/serial/serial')>(),
  listNativeSavedLogs: vi.fn(),
  beginNativeTelemetryExport: vi.fn(),
  appendNativeTelemetryExport: vi.fn(),
  finishNativeTelemetryExport: vi.fn(),
}));
vi.mock('../../lib/captures/captureAnalysis', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/captures/captureAnalysis')>(),
  analyzeNativeCapture: vi.fn(),
}));
// Canvas rendering and disk history are independent of capture-library refreshes.
vi.mock('./TelemetryECharts', () => ({ TelemetryCharts: () => null }));
vi.mock('./TelemetryDecoderPanel', () => ({ TelemetryDecoderPanel: () => null }));
vi.mock('../../lib/telemetry/watchHistory', () => ({
  WatchHistoryJournal: class {
    async latest() { return []; }
    async summary() { return { count: 0, through: 0 }; }
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

const capture: SavedLog = {
  path: '/saved/returned.log', fileName: 'returned.log', sessionName: 'Returned capture',
  sizeBytes: 100, modifiedAt: '2026-10-10T12:00:00Z', metadataAvailable: true, state: 'saved',
};
function workspace(log = capture): SavedAnalysisWorkspace {
  return { id: log.path, name: log.sessionName, updatedAt: 1000, alignment: 'elapsed', chartMode: 'lanes', windowMs: 0, replayRate: 1,
    sources: [{ key: 'capture', kind: 'recorded', target: log.path, name: log.sessionName, selectedFields: [] }], watches: [] };
}

async function indexCapture(sourceId: string, log: SavedLog, lines: string[], decoderProfile?: TelemetryDecoderProfile) {
  const pages = new Map<number, Parameters<CapturePageStore['put']>[2]>();
  const index = new CaptureAnalysisIndex({
    async put(_id, page, value) { pages.set(page, value); },
    async get(_id, page) { return pages.get(page)!; },
    async release() {},
  });
  const store = new TelemetrySessionStore({ decoderProfile });
  store.subscribeRecords(sourceId, (record) => { if (record.type === 'sample') index.append(record.sample); });
  lines.forEach((line, offset) => {
    const sequence = offset + 1;
    const text = `${line}\n`;
    store.ingestOrderedSerialEvent(sourceId, { sessionId: sourceId, port: 'test', sequence,
      timestamp: new Date(Date.parse(log.modifiedAt) + sequence * 1000).toISOString(), text, bytes: [...new TextEncoder().encode(text)] });
  });
  await index.flush(true);
  index.metadata = store.getSnapshot(sourceId);
  return { index, snapshot: (await index.query()).snapshot };
}

describe('analysis capture-library requests', () => {
  let container: HTMLDivElement;
  let root: Root;
  let props: TelemetryAnalysisWorkspaceProps;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    window.localStorage.clear();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    props = { nativeEnabled: true, workspaceVisible: true, sessions: [], selectedSessionId: null,
      onSelectSession: vi.fn(), onRequestConnection: vi.fn(), onRequestedAnalysisRestored: vi.fn(), onRequestedCaptureOpened: vi.fn() };
    vi.mocked(listNativeSavedLogs).mockResolvedValue([]);
    vi.mocked(analyzeNativeCapture).mockImplementation((sourceId, log) => indexCapture(sourceId, log, []));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function render(next: Partial<TelemetryAnalysisWorkspaceProps> = {}) {
    props = { ...props, ...next };
    await act(async () => root.render(<TelemetryAnalysisWorkspace {...props} />));
  }

  function viewedTab() {
    return container.querySelector('[role="tab"][aria-selected="true"]');
  }

  it('offers direct comparison when saved captures exist and no sources are open', async () => {
    const candidate = { ...capture, path: '/saved/candidate.log', sessionName: 'Candidate capture' };
    vi.mocked(listNativeSavedLogs).mockResolvedValue([capture, candidate]);
    await render();

    expect(viewedTab()).toBeNull();
    const comparison = container.querySelector<HTMLDetailsElement>('details.bt-comparison')!;
    expect(comparison?.querySelector('summary')?.textContent ?? '').toContain('Compare test runs');

    await act(async () => { comparison.open = true; });
    for (const [side, log] of [['baseline', capture], ['candidate', candidate]] as const) {
      const picker = comparison.querySelector<HTMLButtonElement>(`[aria-label="${side} capture"]`)!;
      expect(picker.disabled).toBe(false);
      await act(async () => picker.click());
      const option = [...comparison.querySelectorAll<HTMLButtonElement>('[role="option"]')]
        .find((button) => button.textContent === log.sessionName)!;
      await act(async () => option.click());
      expect(picker.textContent).toContain(log.sessionName);
    }
    expect(vi.mocked(analyzeNativeCapture).mock.calls.map(([, log]) => log.path)).toEqual([capture.path, candidate.path]);
  });

  it.each([
    [true, 'Start with a device or capture'],
    [false, 'Open BaudTide desktop to visualize telemetry'],
  ])('shows only setup guidance for an empty workspace (desktop: %s)', async (nativeEnabled, heading) => {
    await render({ nativeEnabled });

    const setup = container.querySelector('.bt-analysis-start');
    expect(setup?.querySelector('h2')?.textContent).toBe(heading);
    expect(setup?.querySelector('button')?.textContent?.trim()).toBe(nativeEnabled ? 'Connect a device' : undefined);
    expect(container.querySelector('.bt-analysis-workbench')).toBeNull();
    expect(container.querySelector('[aria-label="Capture to add"]')).toBeNull();
  });

  it('reopens an indexed capture from Saved Logs as the source for the chart and export', async () => {
    const first = { ...capture, path: '/saved/first.log', fileName: 'first.log', sessionName: 'First capture' };
    const second = { ...capture, path: '/saved/second.log', fileName: 'second.log', sessionName: 'Second capture' };
    vi.mocked(listNativeSavedLogs).mockResolvedValue([first, second]);
    vi.mocked(beginNativeTelemetryExport).mockResolvedValue('export');
    vi.mocked(finishNativeTelemetryExport).mockResolvedValue('/export.csv');
    vi.mocked(analyzeNativeCapture).mockImplementation((sourceId, log) => {
      const reading = `temperature=${log.path === first.path ? 10 : 20}`;
      return indexCapture(sourceId, log, [reading, reading]);
    });

    await render({ requestedCapturePath: first.path });
    await render({ requestedCapturePath: null, workspaceVisible: false });
    await render({ requestedCapturePath: second.path, workspaceVisible: true });
    expect(viewedTab()?.textContent).toContain('Second capture');
    const replayPosition = container.querySelector<HTMLInputElement>('[aria-label="Replay position"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(replayPosition, '500');
      replayPosition.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(replayPosition.getAttribute('aria-valuetext')).toBe('500ms of 1s');
    await render({ requestedCapturePath: null, workspaceVisible: false });
    await render({ requestedCapturePath: first.path, workspaceVisible: true });

    expect(viewedTab()?.textContent).toContain('First capture');
    expect(container.querySelector('[aria-label="Capture to inspect"]')?.textContent).toContain('First capture');
    expect(analyzeNativeCapture).toHaveBeenCalledTimes(2);
    const exportButton = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Export selected');
    expect(exportButton?.disabled).toBe(false);
    await act(async () => exportButton!.click());
    const exportedCsv = vi.mocked(appendNativeTelemetryExport).mock.calls.map(([, contents]) => contents).join('');
    const rows = exportedCsv.trim().split('\n').slice(1).map((line) => line.split(','));
    expect(rows.map((row) => [row[0], row[5], row[6]])).toEqual([
      ['First capture', 'temperature', '10'], ['First capture', 'temperature', '10'],
    ]);
  });

  it('refreshes an active capture that has grown and expands its full-range selection', async () => {
    const active: SavedLog = { ...capture, path: '/saved/growing.log', fileName: 'growing.log', state: 'capturing' };
    const grown = { ...active, sizeBytes: active.sizeBytes + 40 };
    vi.mocked(listNativeSavedLogs).mockResolvedValue([active]);
    vi.mocked(analyzeNativeCapture).mockImplementation((sourceId, log) => {
      const values = log.sizeBytes === active.sizeBytes ? [10, 11] : [10, 11, 12, 13];
      return indexCapture(sourceId, log, values.map((value) => `temperature=${value}`));
    });

    await render({ requestedCapturePath: active.path });
    expect(container.querySelector('[aria-label="Capture time range"]')?.textContent).toContain('2 readings');
    await render({ requestedCapturePath: null, workspaceVisible: false });
    vi.mocked(listNativeSavedLogs).mockResolvedValue([grown]);
    await render({ requestedCapturePath: active.path, workspaceVisible: true });

    expect(container.querySelector('[aria-label="Capture time range"]')?.textContent).toContain('4 readings');
    expect(analyzeNativeCapture).toHaveBeenCalledTimes(2);
  });

  it('refreshes finalized timing while preserving the capture decoder and narrowed range', async () => {
    const active: SavedLog = { ...capture, path: '/saved/finalized.log', fileName: 'finalized.log', state: 'capturing' };
    const finalized: SavedLog = { ...active, state: 'disconnected' };
    const decoder: TelemetryDecoderProfile = { id: 'thermal', name: 'Thermal', version: 1, prefix: 'DATA', separator: 'whitespace',
      fields: [{ column: 1, name: 'temperature', unit: 'C' }], createdAt: 1, updatedAt: 1 };
    const preset = workspace(active);
    preset.sources[0] = { ...preset.sources[0], decoder, selectedFields: ['temperature'], rangeSeconds: { start: 0, end: 1 } };
    storeAnalysisWorkspaces({ version: 1, activeId: preset.id, workspaces: [preset] });
    vi.mocked(listNativeSavedLogs).mockResolvedValue([active]);
    vi.mocked(analyzeNativeCapture).mockImplementation(async (sourceId, log, options) => {
      const result = await indexCapture(sourceId, log, ['DATA 10', 'DATA 11', 'DATA 12', 'DATA 13'], options?.profile);
      result.index.timingMode = log.state === 'capturing' ? 'approximate' : 'recorded';
      return result;
    });

    await render();
    expect(viewedTab()?.textContent).toContain('Approximate timing');
    await render({ workspaceVisible: false });
    vi.mocked(listNativeSavedLogs).mockResolvedValue([finalized]);
    await render({ requestedCapturePath: active.path, workspaceVisible: true });

    expect(viewedTab()?.textContent).toContain('Recorded timing');
    expect(container.querySelector('[aria-label="Capture time range"]')?.textContent).toContain('2 readings');
  });

  it('ignores a superseded capture load while the newer library refresh is pending', async () => {
    const newer = { ...capture, path: '/saved/newer.log', fileName: 'newer.log', sessionName: 'Newer capture' };
    const analyze = vi.mocked(analyzeNativeCapture).getMockImplementation()!;
    const oldLoad = deferred<Awaited<ReturnType<typeof analyzeNativeCapture>>>();
    vi.mocked(analyzeNativeCapture).mockReturnValueOnce(oldLoad.promise);
    vi.mocked(listNativeSavedLogs).mockResolvedValueOnce([capture, newer]);
    await render({ requestedCapturePath: capture.path });
    expect(analyzeNativeCapture).toHaveBeenCalledTimes(1);

    const newRefresh = deferred<SavedLog[]>();
    vi.mocked(listNativeSavedLogs).mockReturnValueOnce(newRefresh.promise);
    await render({ requestedCapturePath: newer.path });
    await act(async () => oldLoad.resolve(await analyze('recorded:' + capture.path, capture)));
    expect(props.onRequestedCaptureOpened).not.toHaveBeenCalled();
    expect(viewedTab()).toBeNull();

    await act(async () => newRefresh.resolve([capture, newer]));
    expect(viewedTab()?.textContent).toContain('Newer capture');
    expect(props.onRequestedCaptureOpened).toHaveBeenCalledTimes(1);
  });

  it('opens an explicit capture after the startup analysis has finished restoring', async () => {
    const requested = { ...capture, path: '/saved/requested.log', fileName: 'requested.log', sessionName: 'Requested capture' };
    storeAnalysisWorkspaces({ version: 1, activeId: capture.path, workspaces: [workspace()] });
    const restoreLoad = deferred<Awaited<ReturnType<typeof analyzeNativeCapture>>>();
    vi.mocked(analyzeNativeCapture).mockReturnValueOnce(restoreLoad.promise).mockImplementation((sourceId, log) =>
      indexCapture(sourceId, log, ['temperature=10 speed=4 power=20 current=5', 'temperature=12 speed=3 power=21 current=7']));
    vi.mocked(listNativeSavedLogs).mockResolvedValue([capture, requested]);

    await render({ requestedCapturePath: requested.path });
    expect(vi.mocked(analyzeNativeCapture).mock.calls.map(([, log]) => log.path)).toEqual([capture.path]);
    expect(props.onRequestedCaptureOpened).not.toHaveBeenCalled();

    await act(async () => restoreLoad.resolve(await indexCapture('recorded:' + capture.path, capture, ['temperature=20', 'temperature=21'])));
    expect([...container.querySelectorAll('[role="tab"]')].map((tab) => tab.querySelector('strong')?.textContent)).toEqual(['Returned capture', 'Requested capture']);
    expect(viewedTab()?.textContent).toContain('Requested capture');
    expect(props.onRequestedCaptureOpened).toHaveBeenCalledTimes(1);

    const selectedControls = () => container.querySelectorAll('[aria-label="Signals by source"] input[type="checkbox"]:checked');
    expect(selectedControls()).toHaveLength(3);
    const exportButton = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Export selected');
    expect(exportButton?.disabled).toBe(false);

    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Clear selected signals"]')!.click());
    await render({ requestedCapturePath: capture.path });
    expect(viewedTab()?.textContent).toContain('Returned capture');
    expect(selectedControls()).toHaveLength(0);
    await render({ requestedCapturePath: requested.path });
    expect(viewedTab()?.textContent).toContain('Requested capture');
    expect(selectedControls()).toHaveLength(0);
  });

  it('waits for fresh logs before restoring a capture unavailable at the previous visit', async () => {
    await render();
    storeAnalysisWorkspaces({ version: 1, activeId: null, workspaces: [workspace()] });
    const refresh = deferred<SavedLog[]>();
    vi.mocked(listNativeSavedLogs).mockReturnValueOnce(refresh.promise);
    await render({ requestedAnalysis: { id: capture.path, revision: 1 } });
    expect(listNativeSavedLogs).toHaveBeenCalledTimes(2);
    expect(props.onRequestedAnalysisRestored).not.toHaveBeenCalled();
    expect(analyzeNativeCapture).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('Unavailable captures');

    await act(async () => refresh.resolve([capture]));
    expect(analyzeNativeCapture).toHaveBeenCalledTimes(1);
    expect(vi.mocked(analyzeNativeCapture).mock.calls[0][1]).toEqual(capture);
    expect(props.onRequestedAnalysisRestored).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="tab"]')?.textContent).toContain(capture.sessionName);
    expect(container.textContent).not.toContain('Unavailable captures');

    // The parent may retain the request while navigation starts another scan.
    await render({ workspaceVisible: false });
    expect(analyzeNativeCapture).toHaveBeenCalledTimes(1);
    expect(props.onRequestedAnalysisRestored).toHaveBeenCalledTimes(1);
  });

  it('ignores a superseded scan and restores only the newest requested analysis', async () => {
    await render();
    const newer = { ...capture, path: '/saved/newer.log', sessionName: 'Newer capture' };
    storeAnalysisWorkspaces({ version: 1, activeId: null, workspaces: [workspace(), workspace(newer)] });
    const oldRefresh = deferred<SavedLog[]>();
    const newRefresh = deferred<SavedLog[]>();
    vi.mocked(listNativeSavedLogs).mockReturnValueOnce(oldRefresh.promise).mockReturnValueOnce(newRefresh.promise);
    await render({ requestedAnalysis: { id: capture.path, revision: 1 } });
    await render({ requestedAnalysis: { id: newer.path, revision: 2 } });
    await act(async () => oldRefresh.resolve([capture]));
    expect(analyzeNativeCapture).not.toHaveBeenCalled();
    expect(props.onRequestedAnalysisRestored).not.toHaveBeenCalled();
    await act(async () => newRefresh.resolve([newer]));
    expect(analyzeNativeCapture).toHaveBeenCalledTimes(1);
    expect(vi.mocked(analyzeNativeCapture).mock.calls[0][1]).toEqual(newer);
    expect(props.onRequestedAnalysisRestored).toHaveBeenCalledTimes(1);
  });

  it('keeps the request pending when the refresh fails and allows a new request to retry', async () => {
    await render();
    storeAnalysisWorkspaces({ version: 1, activeId: null, workspaces: [workspace()] });
    vi.mocked(listNativeSavedLogs).mockRejectedValueOnce(new Error('Capture library is unavailable.'));
    await render({ requestedAnalysis: { id: capture.path, revision: 1 } });
    expect(props.onRequestedAnalysisRestored).not.toHaveBeenCalled();
    expect(analyzeNativeCapture).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Capture library is unavailable.');
    vi.mocked(listNativeSavedLogs).mockResolvedValueOnce([capture]);
    await render({ requestedAnalysis: { id: capture.path, revision: 2 } });
    expect(analyzeNativeCapture).toHaveBeenCalledTimes(1);
    expect(props.onRequestedAnalysisRestored).toHaveBeenCalledTimes(1);
  });

  it('does not let a late restore completion acknowledge a newer pending request', async () => {
    await render();
    const newer = { ...capture, path: '/saved/newer.log', sessionName: 'Newer capture' };
    storeAnalysisWorkspaces({ version: 1, activeId: null, workspaces: [workspace(), workspace(newer)] });
    const analyze = vi.mocked(analyzeNativeCapture).getMockImplementation()!;
    const oldAnalysis = deferred<Awaited<ReturnType<typeof analyzeNativeCapture>>>();
    vi.mocked(analyzeNativeCapture).mockReturnValueOnce(oldAnalysis.promise);
    vi.mocked(listNativeSavedLogs).mockResolvedValueOnce([capture]);
    await render({ requestedAnalysis: { id: capture.path, revision: 1 } });
    expect(analyzeNativeCapture).toHaveBeenCalledTimes(1);

    const refresh = deferred<SavedLog[]>();
    vi.mocked(listNativeSavedLogs).mockReturnValueOnce(refresh.promise);
    await render({ requestedAnalysis: { id: newer.path, revision: 2 } });
    await act(async () => oldAnalysis.resolve(await analyze('recorded:' + capture.path, capture)));
    expect(props.onRequestedAnalysisRestored).not.toHaveBeenCalled();
    await act(async () => refresh.resolve([newer]));
    expect(analyzeNativeCapture).toHaveBeenCalledTimes(2);
    expect(vi.mocked(analyzeNativeCapture).mock.calls[1][1]).toEqual(newer);
    expect(props.onRequestedAnalysisRestored).toHaveBeenCalledTimes(1);
  });
  it('reports damaged comparison checks when restoring a saved analysis', async () => {
    const comparison = { baselinePath: 'a', candidatePath: 'b', baselineField: 'x', candidateField: 'x', baselineEvent: '', candidateEvent: '', startSeconds: 0, endSeconds: 1, checkSet: { binding: {}, checks: [] } };
    window.localStorage.setItem('baudtide.analysis-workspaces.v1', JSON.stringify({ version: 1, activeId: capture.path, workspaces: [{ ...workspace(), comparison }] }));
    vi.mocked(listNativeSavedLogs).mockResolvedValue([capture]);
    await render();
    expect(container.textContent).toContain('Some acceptance checks could not be restored');
  });

});
