// @vitest-environment jsdom
import { act, createRef, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadCommandPresets, MAX_COMMAND_PRESETS, saveCommandPresets } from '../../lib/serial/serialCommands';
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
