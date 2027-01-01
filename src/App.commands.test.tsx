// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultPreferences } from './lib/preferences/preferences';
import { saveCommandSequences } from './lib/serial/commandSequences';
import { loadCommandPresets, saveCommandPresets } from './lib/serial/serialCommands';
import App from './App';

const loadVisualize = vi.hoisted(() => vi.fn());
vi.mock('./components/telemetry/VisualizeScreen', () => {
  loadVisualize();
  return { VisualizeScreen: () => <section aria-label="Test telemetry" /> };
});

const desktop = vi.hoisted(() => ({ invoke: vi.fn(), listeners: new Map<string, Set<(event: unknown) => void>>() }));
vi.mock('./lib/desktop', () => ({
  isDesktopRuntime: () => true,
  invokeDesktop: desktop.invoke,
  listenDesktop: (name: string, callback: (event: unknown) => void) => {
    const listeners = desktop.listeners.get(name) ?? new Set<(event: unknown) => void>();
    listeners.add(callback);
    desktop.listeners.set(name, listeners);
    return () => { listeners.delete(callback); };
  },
}));

let host: HTMLDivElement;
let root: Root;
let writes: string[];
let rejectDisconnect: (error: Error) => void;
let resolveDisconnect: () => void;
let visibility: DocumentVisibilityState;
const identity = 'serial:%2Fdev%2FttyUSB0:115200:8:none:one:none';
const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo');

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() });
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  localStorage.clear();
  sessionStorage.clear();
  writes = [];
  const disconnect = new Promise<void>((resolve, reject) => { resolveDisconnect = resolve; rejectDisconnect = reject; });
  desktop.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    if (command === 'load_preferences') return defaultPreferences();
    if (command === 'list_active_sessions') return [{ id: 'native-1', port: '/dev/ttyUSB0', baudRate: 115200,
      sessionName: 'Board', logPath: '/logs/board.log', settings: { dataBits: 8, parity: 'none', stopBits: 'one', flowControl: 'none' } }];
    if (command === 'take_pending_serial_data') return { events: [], nextSequence: 1, droppedEventCount: 0 };
    if (command === 'watch_snapshot') return { watches: [] };
    if (command === 'log_rules_snapshot') return { rules: [], error: '', interruption: '' };
    if (command === 'list_saved_logs' || command === 'list_serial_ports') return [];
    if (command === 'bench_event_append') return args?.event;
    if (command === 'disconnect_serial_session') return disconnect;
    if (command === 'send_serial_text') { writes.push(args?.text as string); return 1; }
    throw new Error(`Unhandled test desktop command: ${command}`);
  });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  if (originalScrollTo) Object.defineProperty(HTMLElement.prototype, 'scrollTo', originalScrollTo);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
  host.remove(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});

function button(text: string) {
  const result = [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === text);
  if (!result) throw new Error(`Missing button: ${text}`);
  return result;
}

function emitStatus(event: Record<string, unknown>) {
  desktop.listeners.get('serial-status')?.forEach((callback) => callback(event));
}

it('opens connection setup with N after startup recovers an empty bench', async () => {
  const invoke = desktop.invoke.getMockImplementation()!;
  desktop.invoke.mockImplementation((command, args) => command === 'list_active_sessions' ? Promise.resolve([]) : invoke(command, args));
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  await act(async () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true })));
  expect(host.querySelector('.sd-connection-dialog')).not.toBeNull();
});

it.each([
  ['ascii', ['A\t\\x00\\xFF', 'B']],
  ['hex', ['41 09 00 FF ', '42 ']],
] as const)('keeps raw byte formatting and line endings in %s mode', async (encoding, expected) => {
  const settings = defaultPreferences();
  settings.serial.displayEncoding = encoding;
  const invoke = desktop.invoke.getMockImplementation()!;
  desktop.invoke.mockImplementation((command, args) => command === 'load_preferences' ? Promise.resolve(settings) : invoke(command, args));
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  await act(async () => {
    desktop.listeners.get('serial-data')!.forEach((callback) => callback({
      sessionId: 'native-1', sequence: 1, timestamp: '2026-08-10T10:00:00.000Z',
      bytes: [65, 9, 0, 255, 13, 10, 66], text: '', port: '/dev/ttyUSB0',
    }));
    await vi.advanceTimersByTimeAsync(32);
  });
  expect([...host.querySelectorAll('.sd-terminal-line.data code')].map((row) => row.textContent)).toEqual(expected);
});

it('merges split UTF-8, partial rows and CRLF across paints and hidden terminal replay', async () => {
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  let sequence = 0;
  const emit = (bytes: number[]) => {
    const event = { sessionId: 'native-1', port: '/dev/ttyUSB0', sequence: ++sequence,
      timestamp: '2026-08-10T10:00:00.000Z', text: '', bytes };
    desktop.listeners.get('serial-data')!.forEach((callback) => callback(event));
  };
  const send = (text: string) => emit([...new TextEncoder().encode(text)]);
  const rows = () => [...host.querySelectorAll('.sd-terminal-line.data code')].map((row) => row.textContent);
  await act(async () => { send('temp='); send('21'); emit([0xc2]); await vi.advanceTimersByTimeAsync(32); });
  expect(rows()).toEqual(['temp=21']);
  await act(async () => button('Saved logs').click());
  await act(async () => { emit([0xb0]); send('C\r'); send('\n\nsecond'); send(' row'); });
  expect(rows()).toEqual(['temp=21']);
  await act(async () => button('Live terminal').click());
  await act(async () => vi.advanceTimersByTimeAsync(32));
  expect(rows()).toEqual(['temp=21°C', '', 'second row']);

  await act(async () => button('Pause display').click());
  await act(async () => {
    send('\n' + Array.from({ length: 1200 }, (_, i) => `line ${i}\n`).join(''));
    await vi.advanceTimersByTimeAsync(32);
  });
  expect(rows()).toEqual(['temp=21°C', '', 'second row']);
  await act(async () => button('Resume display').click());
  expect(rows()).toEqual(Array.from({ length: 500 }, (_, i) => `line ${i + 700}`));

  const prefix = 'x'.repeat(4096 - ' ↪ continued'.length - 1);
  await act(async () => { send(prefix); send('🚀end\n'); await vi.advanceTimersByTimeAsync(32); });
  expect(rows().slice(-2)).toEqual([prefix + ' ↪ continued', '↪ 🚀end']);
});

it('defers Visualize until requested and keeps both workspaces mounted across navigation', async () => {
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  const terminal = host.querySelector('.sd-sessions-workspace')!;
  expect(terminal.isConnected).toBe(true);
  expect(loadVisualize).not.toHaveBeenCalled();

  await act(async () => button('Visualize').click());
  await act(async () => vi.dynamicImportSettled());
  const telemetry = host.querySelector('[aria-label="Test telemetry"]')!;
  expect(telemetry.parentElement!.hidden).toBe(false);
  expect(terminal.parentElement!.hidden).toBe(true);

  await act(async () => button('Live terminal').click());
  expect(terminal.parentElement!.hidden).toBe(false);
  expect(telemetry.isConnected).toBe(true);
  expect(telemetry.parentElement!.hidden).toBe(true);
});

it('returns to the active terminal from Saved logs when finding output', async () => {
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  await act(async () => button('Saved logs').click());
  const workspace = host.querySelector('.sd-sessions-workspace')!.parentElement!;
  expect(workspace.hidden).toBe(true);
  await act(async () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true })));
  await act(async () => vi.advanceTimersByTimeAsync(32));
  expect(workspace.hidden).toBe(false);
  expect(document.activeElement?.getAttribute('placeholder')).toBe('Find ERROR, sensor name, or any text');
});

function recoverTerminals() {
  const invoke = desktop.invoke.getMockImplementation()!;
  desktop.invoke.mockImplementation(async (command, args) => {
    const result = await invoke(command, args);
    if (command !== 'list_active_sessions') return result;
    return ['Primary', 'Secondary', 'Spare'].map((sessionName, index) => ({
      ...result[0], sessionName, port: `/dev/ttyUSB${index}`, id: `native-${index + 1}`, logPath: `/logs/${index}.log`,
    }));
  });
}

it('keeps a new tab selection when a background tab finishes closing', async () => {
  recoverTerminals();
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  const selected = () => host.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
  expect(selected()).toContain('Primary');
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close Secondary"]')!.click());
  await act(async () => host.querySelector<HTMLButtonElement>('#tab-recovered-native-3')!.click());
  await act(async () => resolveDisconnect());
  expect(host.querySelector('[aria-label="Close Secondary"]')).toBeNull();
  expect(selected()).toContain('Spare');
});

it('selects a surviving tab after simultaneous closes', async () => {
  recoverTerminals();
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[aria-label="Close Primary"]')!.click();
    host.querySelector<HTMLButtonElement>('[aria-label="Close Secondary"]')!.click();
  });
  await act(async () => resolveDisconnect());
  expect(host.querySelectorAll('[role="tab"]')).toHaveLength(1);
  expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Spare');
});

async function changeDraftBaudRate() {
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  await act(async () => button('Preferences').click());
  await act(async () => vi.dynamicImportSettled());
  const chooser = host.querySelector<HTMLButtonElement>('[aria-label="Default baud rate"]')!;
  await act(async () => chooser.click());
  await act(async () => button('9,600 baud').click());
  return chooser;
}

it('preserves unsaved serial settings when changing the theme from the header', async () => {
  const invoke = desktop.invoke.getMockImplementation()!;
  desktop.invoke.mockImplementation((command, args) => command === 'save_preferences'
    ? Promise.resolve(args.settings) : invoke(command, args));
  const baud = await changeDraftBaudRate();
  expect(baud.textContent).toBe('9,600 baud');
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Light theme"]')!.click());
  expect(host.querySelector('.theme-light')).not.toBeNull();
  expect(baud.textContent).toBe('9,600 baud');
});

it('applies a quick theme save to the latest committed preferences', async () => {
  const invoke = desktop.invoke.getMockImplementation()!;
  const writes: Array<ReturnType<typeof defaultPreferences>> = [];
  let finish!: () => void;
  const save = new Promise<void>(resolve => { finish = resolve; });
  desktop.invoke.mockImplementation(async (command, args) => {
    if (command !== 'save_preferences') return invoke(command, args);
    writes.push(args.settings);
    if (writes.length === 1) await save;
    return args.settings;
  });
  await changeDraftBaudRate();
  await act(async () => button('Save preferences').click());
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Sage theme"]')!.click());
  await act(async () => finish());
  expect(writes.map(({ serial, appearance }) => [serial.baudRate, appearance.theme])).toEqual([[9600, 'dark'], [9600, 'sage']]);
});

it('keeps the chosen header theme when a form save queues behind it', async () => {
  const invoke = desktop.invoke.getMockImplementation()!;
  const writes: Array<ReturnType<typeof defaultPreferences>> = [];
  let finish!: () => void;
  const save = new Promise<void>(resolve => { finish = resolve; });
  desktop.invoke.mockImplementation(async (command, args) => {
    if (command !== 'save_preferences') return invoke(command, args);
    writes.push(args.settings);
    if (writes.length === 1) await save;
    return args.settings;
  });
  await changeDraftBaudRate();
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Light theme"]')!.click());
  await act(async () => button('Save preferences').click());
  await act(async () => finish());
  expect(writes.map(({ serial, appearance }) => [serial.baudRate, appearance.theme])).toEqual([[115200, 'light'], [9600, 'light']]);
});

it('stops a delayed command sequence immediately when its tab closes while native disconnect is pending', async () => {
  saveCommandSequences(identity, [{ id: 'test', name: 'Procedure', steps: [
    { id: 'first', name: 'First', command: { payload: 'FIRST', mode: 'text', lineEnding: 'lf' }, expect: '', timeoutMs: 1000, delayMs: 1000 },
    { id: 'second', name: 'Second', command: { payload: 'SECOND', mode: 'text', lineEnding: 'lf' }, expect: '', timeoutMs: 1000, delayMs: 0 },
  ] }]);
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Saved command sequence"]')!.click());
  await act(async () => button('#1 · Procedure · 2 steps').click());
  await act(async () => button('Run sequence').click());
  expect(writes).toEqual(['FIRST\n']);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close Board"]')!.click());
  await act(async () => vi.advanceTimersByTimeAsync(1500));
  expect(writes).toEqual(['FIRST\n']);
  await act(async () => rejectDisconnect(new Error('Backend unavailable')));
  await act(async () => vi.advanceTimersByTimeAsync(1500));
  expect(writes).toEqual(['FIRST\n']);
});

it('stops command repeats when the document becomes hidden and does not restart on return', async () => {
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  const input = host.querySelector<HTMLInputElement>('.sd-send-row input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'PING');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button('Start repeating').click());
  expect(writes).toEqual(['PING\n']);
  await act(async () => { visibility = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); });
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect(writes).toEqual(['PING\n']);
  await act(async () => { visibility = 'visible'; document.dispatchEvent(new Event('visibilitychange')); });
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect(writes).toEqual(['PING\n']);
});

it.each([
  'Disconnected by user. Warning: the saved capture may be incomplete: Could not finalize the raw log: disk full',
  'Disconnected by user. The saved raw log was kept.',
])('keeps the native disconnect outcome visible after the command resolves: %s', async (message) => {
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  await act(async () => button('Disconnect').click());
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Confirm disconnect"] .sd-monitor-danger-button')!.click());
  // Native status is emitted before the disconnect RPC completes.
  await act(async () => emitStatus({ sessionId: 'native-1', port: '/dev/ttyUSB0', status: 'disconnected', message }));
  await act(async () => resolveDisconnect());
  await act(async () => vi.advanceTimersByTimeAsync(32));
  expect(host.textContent).toContain(message);
  expect(host.textContent).not.toContain('Local log remains available.');
  expect(host.querySelector('[aria-label="Confirm disconnect"]')).toBeNull();
  expect(button('Disconnect').disabled).toBe(true);
});

it.each(['close', 'disconnect'])('stops repeat writes immediately on %s intent while the native request is pending', async (action) => {
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  const input = host.querySelector<HTMLInputElement>('.sd-send-row input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'PING');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button('Start repeating').click());
  expect(writes).toEqual(['PING\n']);
  if (action === 'close') {
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close Board"]')!.click());
  } else {
    await act(async () => button('Disconnect').click());
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Confirm disconnect"] .sd-monitor-danger-button')!.click());
  }
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect(writes).toEqual(['PING\n']);
  await act(async () => rejectDisconnect(new Error('Backend unavailable')));
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect(writes).toEqual(['PING\n']);
});

it.each([true, false])('retains a capture error notification after tab close only when native reports a capture error (%s)', async (failed) => {
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close Board"]')!.click());
  const message = failed
    ? 'Disconnected by user. Warning: the saved capture may be incomplete: disk full'
    : 'Disconnected by user. The saved raw log was kept.';
  await act(async () => emitStatus({ sessionId: 'native-1', port: '/dev/ttyUSB0', status: 'disconnected', message,
    ...(failed ? { captureError: 'disk full' } : {}) }));
  await act(async () => resolveDisconnect());
  expect(host.querySelector('[aria-label="Close Board"]')).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('.sd-notification-trigger')!.click());
  const notifications = host.querySelector('[aria-label="Notifications"][role="dialog"]')!;
  if (failed) {
    expect(notifications.textContent).toContain('Capture may be incomplete');
    expect(notifications.textContent).toContain(message);
    expect(notifications.querySelector('.sd-notice-icon.error')).not.toBeNull();
  } else {
    expect(notifications.textContent).not.toContain('Capture may be incomplete');
  }
});

async function editInput(selector: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return input;
}

it('updates a preset from the terminal draft without sending, then loads the new bytes and ending', async () => {
  const preset = { id: 'cal', name: 'Calibration', mode: 'text', payload: 'READ', lineEnding: 'lf' } as const;
  saveCommandPresets(identity, [preset]);
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  const choose = async (selector: string, text: string) => {
    await act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
    const option = [...host.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(item => item.textContent === text);
    await act(async () => option!.click());
    await act(async () => vi.advanceTimersByTimeAsync(20));
  };
  await act(async () => host.querySelector<HTMLElement>('.bt-command-tools summary')!.click());
  const picker = '.bt-command-controls .sd-themed-select-trigger';
  await choose(picker, '#1 · Calibration · text');
  await editInput('.sd-send-row input', 'READ °C');
  await choose('[aria-label^="Line ending"]', 'CRLF');
  await act(async () => button('Edit preset').click());
  const form = host.querySelector('.bt-preset-editor')!;
  expect(form.textContent).toContain('Text · LF · 5 bytes');
  expect(form.textContent).toContain('Text · CRLF · 10 bytes');
  expect(button('Save changes').disabled).toBe(true);
  await act(async () => form.querySelectorAll<HTMLInputElement>('input[type=radio]')[1].click());
  await editInput('.bt-preset-editor .bt-preset-name input', 'Temperature');
  await act(async () => button('Save changes').click());
  expect(loadCommandPresets(identity)).toEqual([{ ...preset, name: 'Temperature', payload: 'READ °C', lineEnding: 'crlf' }]);
  expect(document.activeElement).toBe(button('Edit preset'));
  await editInput('.sd-send-row input', 'OTHER');
  await choose('[aria-label^="Line ending"]', 'LF');
  await choose(picker, '#1 · Temperature · text');
  expect(host.querySelector<HTMLInputElement>('.sd-send-row input')?.value).toBe('READ °C');
  expect(writes).toEqual([]);
  expect(desktop.invoke).not.toHaveBeenCalledWith('send_serial_bytes', expect.anything());
  await act(async () => button('Send').click());
  expect(writes).toEqual(['READ °C\r\n']);
});

it('searches only the current session and mode, recalling payloads without sending', async () => {
  const saved = { version: 1, sendMode: 'text', lineEnding: 'crlf', commandHistory: {
    text: ['READ first', 'OTHER', 'READ second'], hex: ['52 45 41 44'],
  } };
  sessionStorage.setItem('baudtide.serial-composer.native-1', JSON.stringify(saved));
  sessionStorage.setItem('baudtide.serial-composer.native-2', JSON.stringify({
    ...saved, commandHistory: { text: ['READ private'], hex: [] },
  }));
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  await act(async () => button('History (3)').click());
  const results = () => [...host.querySelectorAll('.bt-history-results code')].map((item) => item.textContent);
  expect(results()).toEqual(['READ second', 'OTHER', 'READ first']);
  await editInput('[aria-label="Search command history"]', 'read');
  expect(results()).toEqual(['READ second', 'READ first']);
  await act(async () => host.querySelector<HTMLButtonElement>('.bt-history-results button')!.click());
  const draft = host.querySelector<HTMLInputElement>('.sd-send-row input')!;
  expect(draft.value).toBe('READ second');
  expect(document.activeElement).toBe(draft);
  expect(writes).toEqual([]);
  await act(async () => button('Send').click());
  expect(writes).toEqual(['READ second\r\n']);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Send mode"]')!.click());
  await act(async () => button('Hex').click());
  await act(async () => button('History (1)').click());
  expect(results()).toEqual(['52 45 41 44']);
});

it('previews the exact text and hex drafts, including changed endings and invalid bytes', async () => {
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  const bytes = () => host.querySelector('.bt-byte-preview')?.textContent;
  await editInput('.sd-send-row input', 'é');
  expect(bytes()).toBeUndefined();
  await act(async () => button('Preview bytes').click());
  expect(bytes()).toBe('C3 A9 0A');
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Line ending, LF"]')!.click());
  await act(async () => button('CRLF').click());
  expect(bytes()).toBe('C3 A9 0D 0A');
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Send mode"]')!.click());
  await act(async () => button('Hex').click());
  await editInput('.sd-send-row input', 'FF,,00');
  expect(bytes()).toBeUndefined();
  expect(host.querySelector('.bt-inspector-body [role="alert"]')?.textContent).toContain('separator');
  await editInput('.sd-send-row input', 'FF, 0x00');
  expect(bytes()).toBe('FF 00');
  expect(writes).toEqual([]);
  expect(desktop.invoke.mock.calls.some(([name]) => name === 'send_serial_bytes')).toBe(false);
});

it('validates the repeat limit, counts completed writes and re-enables the composer', async () => {
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  const draft = await editInput('.sd-send-row input', 'TEST');
  await act(async () => host.querySelector<HTMLInputElement>('.bt-repeat-limit input')!.click());
  await editInput('[aria-label="Total sends"]', '0');
  await act(async () => button('Start repeating').click());
  expect(writes).toEqual([]);
  expect(host.textContent).toContain('whole number');
  await editInput('[aria-label="Total sends"]', '2');
  await act(async () => button('Start repeating').click());
  expect(writes).toEqual(['TEST\n']);
  expect(draft.disabled).toBe(true);
  expect(host.textContent).toContain('1 of 2 sent');
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(writes).toEqual(['TEST\n', 'TEST\n']);
  expect(draft.disabled).toBe(false);
  expect(button('Start repeating').disabled).toBe(false);
});

it('freezes only filtered, paused rows and their context while live data continues', async () => {
  const writeText = vi.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  await act(async () => root.render(<App />));
  await act(async () => vi.advanceTimersByTimeAsync(140));
  let sequence = 0;
  const emit = async (text: string) => act(async () => {
    sequence++;
    desktop.listeners.get('serial-data')!.forEach((callback) => callback({
      sessionId: 'native-1', sequence, timestamp: '2026-08-10T10:00:00.000Z',
      bytes: [...new TextEncoder().encode(text)], text: '', port: '/dev/ttyUSB0',
    }));
    await vi.advanceTimersByTimeAsync(32);
  });
  const rows = () => [...host.querySelectorAll('.sd-terminal-line code')].map((row) => row.textContent);
  const trigger = host.querySelector<HTMLButtonElement>('[aria-label="Display snapshot"]')!;
  expect(trigger.disabled).toBe(true);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Open live output filters"]')!.click());
  await act(async () => button('Errors').click());
  await emit('boot\nbefore\nER');
  expect(rows()).toEqual([]);
  await emit('ROR 1\nafter\nother\n');
  expect(rows()).toEqual(['ERROR 1']);
  await act(async () => {
    const radius = host.querySelector<HTMLSelectElement>('.bt-filter-context select')!;
    radius.value = '1';
    radius.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(rows()).toEqual(['before', 'ERROR 1', 'after']);
  expect(host.querySelectorAll('.sd-terminal-line.is-filtered')).toHaveLength(1);
  expect(host.textContent).toContain('1 of 5 displayed lines match. 3 shown with context.');
  await act(async () => button('Pause display').click());
  await emit('ERROR 2\n');
  await act(async () => trigger.click());
  expect(host.querySelector('.bt-snapshot pre')?.textContent).toMatch(/^\[\d\d:\d\d:\d\d\.000\] before/);
  await act(async () => button('Resume display').click());
  expect(rows()).toContain('ERROR 2');
  await act(async () => host.querySelector<HTMLInputElement>('.bt-snapshot input')!.click());
  const expected = 'before\nERROR 1\nafter\n';
  expect(host.querySelector('.bt-snapshot pre')?.textContent).toBe(expected);
  await act(async () => button('Copy snapshot').click());
  expect(host.textContent).toContain('Clipboard unavailable');
  await act(async () => button('Copy snapshot').click());
  expect(writeText).toHaveBeenLastCalledWith(expected);
  expect(host.textContent).toContain('Snapshot copied.');
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close snapshot"]')!.click());
  expect(document.activeElement).toBe(trigger);
  expect(host.querySelector('.bt-snapshot')).toBeNull();
  await act(async () => trigger.click());
  await act(async () => button('Wi-Fi').click());
  expect(rows()).toEqual([]);
  expect(host.querySelector('.bt-snapshot pre')?.textContent).toContain('ERROR 2');
  await act(async () => host.querySelector('.bt-snapshot')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(trigger.disabled).toBe(true);
  expect(document.activeElement).toBe(host.querySelector('.sd-terminal-output'));
  await act(async () => button('Clear filter').click());
  expect(rows()).toEqual(['boot', 'before', 'ERROR 1', 'after', 'other', 'ERROR 2']);
});
