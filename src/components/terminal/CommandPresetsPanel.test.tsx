// @vitest-environment jsdom
import { act, createRef, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadCommandPresets, MAX_COMMAND_PRESETS, saveCommandPresets } from '../../lib/serial/serialCommands';
import { serializeCommandPresets } from '../../lib/serial/commandPresetFile';
import { defaultSerialConnectionSettings } from '../../lib/serial/serial';
import { loadSessionWorkspaces, saveSessionWorkspace } from '../../lib/workspaces/sessionWorkspaces';
import { CommandPresetsPanel } from './CommandPresetsPanel';

const identity = 'serial:%2Fdev%2FttyUSB0:115200:8:none:one:none';
const preset = { id: 'one', name: 'Probe', mode: 'text', lineEnding: 'lf', payload: 'READ' } as const;
const hex = { mode: 'hex', lineEnding: 'cr', payload: '00 ff' } as const;
let host: HTMLDivElement;
let root: Root;
let props: ComponentProps<typeof CommandPresetsPanel>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  props = { identity, sessionId: 'first', stopRef: createRef(), enabled: true, draft: hex,
    onLoad: vi.fn(), onSend: vi.fn(async () => {}), onRepeatingChange: vi.fn() };
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function render(changes: Partial<typeof props> = {}) {
  props = { ...props, ...changes };
  await act(async () => root.render(<CommandPresetsPanel {...props} />));
}

function button(text: string) {
  const control = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === text);
  if (!control) throw new Error(`Missing button: ${text}`);
  return control;
}

const click = (item: HTMLElement) => act(async () => item.click());
const nameInput = () => host.querySelector<HTMLInputElement>('.bt-preset-editor .bt-preset-name input')!;
const draftOption = () => host.querySelectorAll<HTMLInputElement>('input[type=radio]')[1];

const incoming = { ...hex, id: 'incoming', name: 'Probe' };
const packet = serializeCommandPresets([preset, incoming, { ...incoming, id: 'dup', lineEnding: 'none' },
  { ...preset, id: 'third', name: 'Stop', payload: 'STOP' }]);
const checks = () => host.querySelectorAll<HTMLInputElement>('.bt-preset-list input');

async function chooseFile(text = async () => packet) {
  const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
  Object.defineProperty(input, 'files', { value: [{ size: 1000, text }], configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
}

it('reviews a file, skips duplicates and adds only chosen commands without loading or sending', async () => {
  saveCommandPresets(identity, [preset]);
  await render();
  await click(host.querySelector('summary')!);
  await chooseFile();
  expect([...checks()].map(box => box.disabled)).toEqual([true, false, true, false]);
  expect(host.textContent).toContain('Same name, different command');
  expect(host.textContent).toContain('Hex · no ending · 2 bytes');
  expect(button('Add selected').disabled).toBe(true);
  await click(checks()[1]);
  expect(loadCommandPresets(identity)).toEqual([preset]);
  await click(button('Add selected'));
  const saved = loadCommandPresets(identity);
  expect(saved).toEqual([preset, { ...incoming, id: expect.any(String) }]);
  expect(saved[1].id).not.toBe(incoming.id);
  expect(document.activeElement).toBe(button('Import presets'));
  expect(props.onLoad).not.toHaveBeenCalled();
  expect(props.onSend).not.toHaveBeenCalled();
});

it('honors free slots, preserves existing entries and allows retries after a storage failure', async () => {
  const saved = Array.from({ length: MAX_COMMAND_PRESETS - 1 }, (_, i) => ({ ...preset, id: String(i) }));
  saveCommandPresets(identity, saved);
  await render();
  await click(host.querySelector('summary')!);
  await chooseFile();
  await click(button('Select all'));
  expect(button('Add selected').disabled).toBe(true);
  expect(host.textContent).toContain('1 slot free');
  await click(checks()[3]);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('Full'); });
  await click(button('Add selected'));
  expect(host.querySelector('[role=alert]')?.textContent).toContain('try again');
  expect(loadCommandPresets(identity)).toEqual(saved);
  expect(checks()[1].checked).toBe(true);
  await click(button('Add selected'));
  expect(loadCommandPresets(identity)).toEqual([...saved, { ...incoming, id: expect.any(String) }]);
  expect(document.activeElement).toBe(host.querySelector('summary'));
  expect(button('Export presets').disabled).toBe(false);
});

it('does not overwrite a library changed outside this terminal during file review', async () => {
  await render();
  await click(host.querySelector('summary')!);
  await chooseFile();
  await click(checks()[0]);
  localStorage.setItem(`baudtide.command-presets.v1.${identity}`, JSON.stringify([incoming]));
  await click(button('Add selected'));
  expect(host.querySelector('[role=alert]')?.textContent).toContain('changed');
  expect(loadCommandPresets(identity)).toEqual([incoming]);
  expect(checks()[0].checked).toBe(false);
  expect(checks()[1].disabled).toBe(true);
  await click(checks()[0]);
  await click(button('Add selected'));
  expect(loadCommandPresets(identity)).toEqual([incoming, { ...preset, id: expect.any(String) }]);
});

it('keeps a repeat independent and blocks import until it stops', async () => {
  await render();
  await click(host.querySelector('summary')!);
  await chooseFile();
  await click(checks()[0]);
  await click(button('Start repeating'));
  expect(button('Add selected').disabled).toBe(true);
  await click(button('Stop repeating'));
  await click(button('Add selected'));
  expect(loadCommandPresets(identity)).toHaveLength(1);
  expect(props.onSend).toHaveBeenCalledTimes(1);
});

it('discards pending imports on session changes and allows cancelling invalid files', async () => {
  await render();
  await click(host.querySelector('summary')!);
  let finish!: (json: string) => void;
  await chooseFile(() => new Promise(resolve => { finish = resolve; }));
  await render({ sessionId: 'second', identity: 'other' });
  await act(async () => finish(packet));
  expect(checks()).toHaveLength(0);
  await chooseFile(async () => 'not json');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('version 1');
  await click(button('Cancel'));
  expect(document.activeElement).toBe(button('Import presets'));
  expect(loadCommandPresets(identity)).toEqual([]);
  expect(loadCommandPresets('other')).toEqual([]);
});

it('requires an explicit export selection, supports Escape and downloads only checked presets', async () => {
  saveCommandPresets(identity, [preset, incoming]);
  await render();
  await click(host.querySelector('summary')!);
  await click(button('Export presets'));
  expect(button('Download JSON').disabled).toBe(true);
  await click(button('Select all'));
  await act(async () => { checks()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(document.activeElement).toBe(button('Export presets'));
  await click(button('Export presets'));
  await click(checks()[1]);
  const blob = vi.fn(() => 'blob:presets');
  vi.stubGlobal('URL', { createObjectURL: blob, revokeObjectURL: vi.fn() });
  vi.useFakeTimers();
  try {
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await click(button('Download JSON'));
    expect(download).toHaveBeenCalledOnce();
    expect(blob).toHaveBeenCalledWith(expect.objectContaining({ size: new Blob([serializeCommandPresets([incoming])]).size }));
    vi.advanceTimersByTime(1000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:presets');
  } finally { vi.useRealTimers(); }
  expect(props.onLoad).not.toHaveBeenCalled();
  expect(props.onSend).not.toHaveBeenCalled();
});

async function edit() {
  await render();
  await click(host.querySelector('summary')!);
  await click(host.querySelector<HTMLButtonElement>('[aria-label="Saved command"]')!);
  await click(host.querySelector<HTMLButtonElement>('[role="option"]')!);
  await click(button('Edit preset'));
}

async function rename(name: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(nameInput(), name);
    nameInput().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('updates one ID in a full library, preserving neighboring edits, other devices and bench snapshots', async () => {
  const originals = Array.from({ length: MAX_COMMAND_PRESETS }, (_, i) => ({ ...preset, id: String(i) }));
  saveCommandPresets(identity, originals);
  saveCommandPresets('other', originals);
  const snapshot = saveSessionWorkspace({ name: 'Bench', layout: 'tabs', sessionIdentities: [identity], selectedSessionIdentity: identity,
    connections: [{ identity, port: '/dev/ttyUSB0', baudRate: 115200, sessionName: 'Board', settings: defaultSerialConnectionSettings,
      lineEnding: 'lf', displayEncoding: 'utf8', showTimestamps: false, reconnectWhenDeviceReturns: false, commands: originals }] });
  expect(snapshot.ok).toBe(true);
  await edit();
  expect(host.textContent).toContain('Hex · no ending · 2 bytes');
  await click(draftOption());
  const latest = originals.map((p, i) => i === 1 ? { ...p, payload: 'NEW' } : p);
  localStorage.setItem(`baudtide.command-presets.v1.${identity}`, JSON.stringify(latest));
  await click(button('Save changes'));
  expect(loadCommandPresets(identity)).toEqual([{ ...originals[0], ...hex }, ...latest.slice(1)]);
  expect(loadCommandPresets('other')).toEqual(originals);
  expect(loadSessionWorkspaces().workspaces).toEqual(snapshot.ok ? [snapshot.workspace] : []);
  expect(props.onLoad).toHaveBeenCalledTimes(1);
  expect(props.onSend).not.toHaveBeenCalled();
});

it('requires fresh consent after a draft change and still allows a rename with invalid hex', async () => {
  saveCommandPresets(identity, [preset]);
  await edit();
  await click(draftOption());
  await render({ draft: { ...hex, payload: 'FE' } });
  expect(draftOption().checked).toBe(false);
  expect(button('Save changes').disabled).toBe(true);
  await render({ draft: { ...hex, payload: 'GG' } });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('not a byte');
  expect(draftOption()).toBeUndefined();
  await rename('  ');
  expect(button('Save changes').disabled).toBe(true);
  await rename('  Renamed  ');
  await click(button('Save changes'));
  expect(loadCommandPresets(identity)).toEqual([{ ...preset, name: 'Renamed' }]);
  expect(props.onSend).not.toHaveBeenCalled();
});

it.each(['modified', 'removed'])('does not overwrite a preset %s after the editor opens', async change => {
  saveCommandPresets(identity, [preset]);
  await edit();
  await click(draftOption());
  const latest = change === 'modified' ? [{ ...preset, lineEnding: 'crlf' as const }] : [];
  await act(async () => saveCommandPresets(identity, latest));
  await click(button('Save changes'));
  expect(loadCommandPresets(identity)).toEqual(latest);
  expect(host.textContent).toContain('changed or was removed');
  expect(document.activeElement).toBe(host.querySelector('summary'));
});

it('retains edits on failed writes and supports retry', async () => {
  saveCommandPresets(identity, [preset]);
  await edit();
  await rename('Sensor');
  expect(host.querySelector('summary')?.textContent).toContain('Editing preset #1 · Probe');
  expect(host.textContent).toContain('Only the preset name will change.');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('Full'); });
  await click(button('Save changes'));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('try again');
  expect(nameInput().value).toBe('Sensor');
  expect(loadCommandPresets(identity)).toEqual([preset]);
  await click(button('Save changes'));
  expect(loadCommandPresets(identity)).toEqual([{ ...preset, name: 'Sensor' }]);
});

it('keeps repeat controls independent and prevents a preset update during a repeat', async () => {
  saveCommandPresets(identity, [preset]);
  await edit();
  await click(draftOption());
  await click(button('Start repeating'));
  expect(props.onSend).toHaveBeenCalledTimes(1);
  expect(button('Save changes').disabled).toBe(true);
  await click(button('Save changes'));
  expect(loadCommandPresets(identity)).toEqual([preset]);
  await click(button('Stop repeating'));
  expect(button('Save changes').disabled).toBe(false);
  await click(button('Cancel'));
  expect(loadCommandPresets(identity)).toEqual([preset]);
  expect(props.onSend).toHaveBeenCalledTimes(1);
});

it('cancels with Escape and clears edits across session and device changes', async () => {
  saveCommandPresets(identity, [preset]);
  saveCommandPresets('other', [preset]);
  await edit();
  await rename('Cancel');
  await act(async () => { nameInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(document.activeElement).toBe(button('Edit preset'));
  await click(button('Edit preset'));
  expect(nameInput().value).toBe('Probe');
  await render({ sessionId: 'second' });
  expect(nameInput()).toBeNull();
  await click(button('Edit preset'));
  await render({ identity: 'other' });
  expect(nameInput()).toBeNull();
  expect(loadCommandPresets(identity)).toEqual([preset]);
  expect(loadCommandPresets('other')).toEqual([preset]);
  expect(props.onSend).not.toHaveBeenCalled();
});
