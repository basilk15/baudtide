// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CaptureEventTimeline, type EventInspection } from './CaptureEventTimeline';
import type { CaptureEvent } from '../../lib/captures/captureEvents';

const event: CaptureEvent = {
  id: 'marker', kind: 'note', label: 'Motor started', timestamp: '2026-11-30T08:00:00.000Z',
  capturePath: 'C:/private/captures/motor.log', sourceName: 'Device A', note: 'Bench note',
};
const anchor = Date.parse(event.timestamp);
const loaded: EventInspection = {
  event, loading: false, error: '', context: {
    timingMode: 'approximate', matched: 5, lines: [
      { timestampMs: anchor - 125, text: '  waiting', shortened: false },
      { timestampMs: anchor, text: '', shortened: false },
      { timestampMs: anchor + 1000, text: 'motor ready', shortened: true },
    ],
  },
};
const updatedWindow: EventInspection = {
  ...loaded, context: {
    timingMode: 'recorded', matched: 1, lines: [{ timestampMs: anchor, text: 'updated output', shortened: false }],
  },
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(inspection: EventInspection | null) {
  await act(async () => root.render(<CaptureEventTimeline events={[event]} inspection={inspection} markerError=""
    busy={false} onInspect={vi.fn()} onCloseInspection={vi.fn()} onSaveMarker={vi.fn()} />));
}

function copyButton() {
  return [...host.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Copy serial excerpt');
}

async function copy() {
  const button = copyButton();
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

it('copies the loaded excerpt with display timing and truncation notices, omitting local path metadata', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  await render(loaded);
  expect(writeText).not.toHaveBeenCalled();

  await copy();

  expect(writeText).toHaveBeenCalledExactlyOnceWith([
    'Motor started · 2026-11-30T08:00:00.000Z',
    '3 of 5 lines · nearest lines shown',
    'This capture has approximate timing. Line positions are estimated from byte offsets.',
    '',
    '−0.125s\t  waiting',
    '+0.000s\t',
    '+1.000s\tmotor ready … [line shortened]',
  ].join('\n'));
  expect(host.querySelector('[role="status"]')?.textContent).toContain('Serial excerpt copied');
});

it.each([
  null,
  { ...loaded, loading: true },
  { ...loaded, error: 'The capture is unavailable.' },
  { ...loaded, context: { timingMode: 'recorded', matched: 0, lines: [] } },
] satisfies (EventInspection | null)[])('hides copy when there is no successfully loaded excerpt (%#)', async (inspection) => {
  await render(inspection);
  expect(copyButton()).toBeUndefined();
});

it.each(['denied', 'unavailable'])('shows a local error when clipboard access is %s', async (mode) => {
  vi.stubGlobal('navigator', { clipboard: mode === 'denied' ? { writeText: vi.fn().mockRejectedValue(new Error('denied')) } : undefined });
  await render(loaded);

  await copy();

  expect(host.querySelector('[role="alert"]')?.textContent).toContain(mode === 'denied' ? 'Could not copy' : 'Clipboard is unavailable');
  expect(copyButton()?.disabled).toBe(false);
  await render(updatedWindow);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('ignores late feedback from an old excerpt and copies the newly applied window', async () => {
  let finish!: () => void;
  const writeText = vi.fn().mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; })).mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  await render(loaded);
  await copy();
  await render(updatedWindow);

  await act(async () => finish());
  expect(host.querySelector('[role="status"]')?.textContent ?? '').not.toContain('copied');

  await copy();
  expect(writeText).toHaveBeenLastCalledWith('Motor started · 2026-11-30T08:00:00.000Z\n1 of 1 lines\n\n+0.000s\tupdated output');
  expect(host.querySelector('[role="status"]')?.textContent).toContain('Serial excerpt copied');
  await render(null);
  await render(loaded);
  expect(host.querySelector('[role="status"]')?.textContent ?? '').not.toContain('copied');
});
