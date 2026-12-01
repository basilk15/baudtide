// @vitest-environment jsdom
import { act, createRef, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadCommandSequences, MAX_COMMAND_SEQUENCES, saveCommandSequences, type CommandSequence } from '../../lib/serial/commandSequences';
import { loadCommandPresets, saveCommandPresets } from '../../lib/serial/serialCommands';
import { defaultSerialConnectionSettings } from '../../lib/serial/serial';
import { loadSessionWorkspaces, saveSessionWorkspace } from '../../lib/workspaces/sessionWorkspaces';
import { CommandSequencePanel } from './CommandSequencePanel';

vi.mock('../../lib/captures/benchEvents', () => ({ recordCommandEvent: vi.fn(async () => {}) }));

const identity = 'serial:%2Fdev%2FttyUSB0:115200:8:none:one:none';
const otherIdentity = 'serial:board-b:115200:8:none:one:none';
const command = { payload: 'PING', mode: 'text', lineEnding: 'lf' } as const;
const sequence = (id: string, name: string): CommandSequence => ({
  id, name, steps: [{ id: 'step', name: 'Ping', command, expect: '', timeoutMs: 1000, delayMs: 5000 }],
});
const selected = sequence('selected', 'Calibration');
const neighbor = sequence('neighbor', 'Calibration');

let host: HTMLDivElement;
let root: Root;
let props: ComponentProps<typeof CommandSequencePanel>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  props = { identity, sessionId: 'session-a', capturePath: '/logs/board.log', sourceName: 'Board',
    enabled: true, blocked: false, draft: command, observerRef: createRef(), stopRef: createRef(),
    onSend: vi.fn(async () => {}), onRunningChange: vi.fn() };
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render(overrides?: Partial<typeof props>) {
  props = { ...props, ...overrides };
  await act(async () => root.render(<CommandSequencePanel {...props} />));
  const details = host.querySelector('details')!;
  if (!details.open) {
    await act(async () => {
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
  }
}

function button(label: string, container: ParentNode = host) {
  const control = [...container.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === label);
  if (!control) throw new Error(`Missing button: ${label}`);
  return control;
}

const chooser = () => host.querySelector<HTMLButtonElement>('button[aria-label^="Saved command sequence"]')!;
const prompt = () => host.querySelector('[role="group"][aria-label^="Delete command sequence"]');
const click = async (control: HTMLButtonElement) => act(async () => control.click());

async function selectFirst() {
  await click(chooser());
  await click(host.querySelector<HTMLButtonElement>('[role="option"]')!);
  // The picker restores focus on the next frame before keyboard navigation continues.
  await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
}

const nameInput = () => host.querySelector<HTMLInputElement>('.bt-sequence-editor input[maxlength="80"]')!;

async function renameDraft(name: string) {
  const input = nameInput();
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(input, name);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function chooseFile(contents: Promise<string>, filename = 'procedure.json') {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [{ name: filename, size: 1000, text: () => contents }],
  });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
}

it('reviews an imported sequence before saving and leaves other sequences untouched', async () => {
  saveCommandSequences(identity, [selected]);
  await render();
  await selectFirst();
  const json = JSON.stringify({
    format: 'baudtide.command-sequence', version: 1,
    name: 'Calibration', steps: selected.steps.map(({ id, ...step }) => step),
  });
  await chooseFile(Promise.resolve(json));
  expect(host.querySelector('[aria-label="Review imported command sequence"]')).not.toBeNull();
  expect(document.activeElement).toBe(nameInput());
  expect(loadCommandSequences(identity)).toEqual([selected]);
  expect(button('Run sequence').disabled).toBe(true);
  await click(button('Cancel'));
  expect(document.activeElement).toBe(button('Import sequence'));
  expect(loadCommandSequences(identity)).toEqual([selected]);
  await chooseFile(Promise.resolve(json));
  await click(button('Save sequence'));
  const library = loadCommandSequences(identity);
  expect(library).toHaveLength(2);
  expect(library[0]).toEqual(selected);
  expect(library[1]).toMatchObject({ name: 'Calibration', steps: [{ command, expect: '' }] });
  expect(library[1].id).not.toBe(selected.id);
  expect(chooser().textContent).toContain('#2');
  expect(loadCommandSequences(otherIdentity)).toEqual([]);
  expect(props.onSend).not.toHaveBeenCalled();
});

it('reports a bad file and discards a pending read after the terminal context changes', async () => {
  await render();
  await chooseFile(Promise.resolve('{}'));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('BaudTide command sequence');
  expect(nameInput()).toBeNull();
  let finish!: (json: string) => void;
  await chooseFile(new Promise(resolve => { finish = resolve; }));
  await render({ identity: otherIdentity, sessionId: 'session-b' });
  await act(async () => finish(JSON.stringify({
    format: 'baudtide.command-sequence', version: 1,
    name: 'Board A', steps: selected.steps,
  })));
  expect(nameInput()).toBeNull();
  expect(loadCommandSequences(identity)).toEqual([]);
  expect(loadCommandSequences(otherIdentity)).toEqual([]);
});

it('preserves imported carriage returns when editing other command text', async () => {
  await render();
  await chooseFile(Promise.resolve(JSON.stringify({
    format: 'baudtide.command-sequence', version: 1,
    name: 'Multiline',
    steps: [{ ...selected.steps[0], command: { ...command, payload: 'PING\r\nSTATUS\rLITERAL\\r' } }],
  })));
  const input = host.querySelector('textarea')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(input, input.value.replace('PING', 'PONG'));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(button('Save sequence'));
  expect(loadCommandSequences(identity)[0]?.steps[0].command.payload).toBe('PONG\r\nSTATUS\rLITERAL\\r');
});

it('discards a file read that finishes as the panel closes', async () => {
  await render();
  let finish!: (json: string) => void;
  await chooseFile(new Promise(resolve => { finish = resolve; }));
  const details = host.querySelector('details')!;
  await act(async () => {
    details.open = false;
    finish(JSON.stringify({
      format: 'baudtide.command-sequence', version: 1,
      name: 'Pending import', steps: selected.steps,
    }));
  });
  expect(nameInput()).toBeNull();
});

it('copies every step from the selected ID and saves a separate editable sequence for this device', async () => {
  const original = { ...selected, steps: [
    { ...selected.steps[0], expect: 'PONG', timeoutMs: 1250, delayMs: 250 },
    { id: 'read', name: 'Read', command: { payload: 'AA 01 FF', mode: 'hex', lineEnding: 'none' }, expect: 'ok', timeoutMs: 3100, delayMs: 0 },
  ] } satisfies CommandSequence;
  saveCommandSequences(identity, [neighbor, original]);
  saveCommandSequences(otherIdentity, [selected]);
  await render();
  await click(chooser());
  await click(host.querySelectorAll<HTMLButtonElement>('[role="option"]')[1]);
  await click(button('Duplicate sequence'));
  expect(document.activeElement).toBe(nameInput());
  expect(nameInput().value).toBe('Calibration (copy)');
  expect(loadCommandSequences(identity)).toEqual([neighbor, original]);
  expect(button('Run sequence').disabled).toBe(true);
  await renameDraft('  Calibration  ');
  await click(button('Save sequence'));
  const library = loadCommandSequences(identity);
  const copy = library[2];
  expect(library.slice(0, 2)).toEqual([neighbor, original]);
  expect(copy.name).toBe(original.name);
  expect(library.slice(0, 2).map((seq) => seq.id)).not.toContain(copy.id);
  expect(copy.steps.map(({ id, ...step }) => step)).toEqual(original.steps.map(({ id, ...step }) => step));
  const originalStepIds = original.steps.map((step) => step.id);
  expect(copy.steps.every((step) => !originalStepIds.includes(step.id))).toBe(true);
  expect(new Set(copy.steps.map((step) => step.id)).size).toBe(copy.steps.length);
  expect(chooser().textContent).toContain('#3 · Calibration · 2 steps · Ping');
  await click(button('Edit sequence'));
  await renameDraft('Revised copy');
  await click(button('Save sequence'));
  expect(loadCommandSequences(identity)).toEqual([neighbor, original, { ...copy, name: 'Revised copy' }]);
  expect(loadCommandSequences(otherIdentity)).toEqual([selected]);
  expect(props.onSend).not.toHaveBeenCalled();
  expect(props.onRunningChange).not.toHaveBeenCalled();
});

it.each(['Cancel', 'Escape'])('discards a duplicate with %s and restores keyboard focus', async (action) => {
  const original = { ...selected, name: 'A'.repeat(72) + '😀'.repeat(4) };
  saveCommandSequences(identity, [original]);
  await render();
  expect(button('Duplicate sequence').disabled).toBe(true);
  await selectFirst();
  const trigger = button('Duplicate sequence');
  await click(trigger);
  expect(nameInput().value).toBe('A'.repeat(72) + ' (copy)');
  expect(nameInput().value.length).toBeLessThanOrEqual(80);
  const writes = vi.spyOn(Storage.prototype, 'setItem');
  if (action === 'Cancel') await click(button('Cancel'));
  else await act(async () => nameInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(nameInput()).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(chooser().textContent).toContain(original.name);
  expect(writes).not.toHaveBeenCalled();
  expect(props.onSend).not.toHaveBeenCalled();
});

it('blocks duplication at capacity and preserves a draft when the latest library fills before save', async () => {
  const library = [selected, ...Array.from({ length: MAX_COMMAND_SEQUENCES - 2 }, (_, i) => sequence(`proc-${i}`, `Procedure ${i}`))];
  const full = [...library, neighbor];
  saveCommandSequences(identity, full);
  await render();
  await selectFirst();
  expect(button('Duplicate sequence').disabled).toBe(true);
  expect(button('Edit sequence').disabled).toBe(false);
  await act(async () => saveCommandSequences(identity, library));
  await click(button('Duplicate sequence'));
  localStorage.setItem(`baudtide.command-sequences.v1.${identity}`, JSON.stringify(full));
  const writes = vi.spyOn(Storage.prototype, 'setItem');
  await click(button('Save sequence'));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('24');
  expect(nameInput().value).toBe('Calibration (copy)');
  expect(writes).not.toHaveBeenCalled();
  expect(loadCommandSequences(identity)).toEqual(full);
  await act(async () => saveCommandSequences(identity, library));
  await click(button('Save sequence'));
  expect(loadCommandSequences(identity)).toHaveLength(MAX_COMMAND_SEQUENCES);
  expect(button('Duplicate sequence').disabled).toBe(true);
  expect(props.onSend).not.toHaveBeenCalled();
});

it('starts every option with a unique position even when imported labels look alike', async () => {
  const commonPrefix = ' '.repeat(120) + 'board'.repeat(7);
  saveCommandSequences(identity, [
    sequence(commonPrefix + ' A', 'Calibration'),
    sequence(commonPrefix + '\tA', ' Calibration '),
    sequence('#3', '#1 · Calibration · 1 step · Ping'),
    sequence('board-c', 'Calib  ration'),
    sequence('board-d', 'Calib\tration'),
  ]);
  await render();
  await click(chooser());
  const labels = [...host.querySelectorAll('[role="option"]')].map((option) => option.textContent);
  expect(labels).toEqual([
    '#1 · Calibration · 1 step · Ping',
    '#2 · Calibration · 1 step · Ping',
    '#3 · #1 · Calibration · 1 step · Ping · 1 step',
    '#4 · Calib  ration · 1 step',
    '#5 · Calib\tration · 1 step',
  ]);
});

it('keeps the chosen label in the prompt and closed picker across a library reorder', async () => {
  saveCommandSequences(identity, [selected, neighbor]);
  await render();
  await click(chooser());
  const options = [...host.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  const label = options[1].textContent!;
  await click(options[1]);
  expect.soft(chooser().getAttribute('aria-label')).toBe(`Saved command sequence, ${label}`);
  await click(button('Delete sequence…'));
  await act(async () => saveCommandSequences(identity, [neighbor, selected]));
  expect(prompt()?.textContent).toContain(label);
  expect(prompt()?.getAttribute('aria-label')).toContain(label);
  expect(chooser().textContent).toBe(label);
  expect(chooser().getAttribute('aria-label')).toBe(`Saved command sequence, ${label}`);
  await click(button('Delete sequence', prompt()!));
  expect(loadCommandSequences(identity)).toEqual([selected]);
});

it.each(['Calibration', '  Calibration  '])('can delete immediately after saving %j with a padded step name', async (name) => {
  saveCommandSequences(identity, [neighbor, { ...selected, name: 'Draft' }]);
  await render();
  await click(chooser());
  await click(host.querySelectorAll<HTMLButtonElement>('[role="option"]')[1]);
  await click(button('Edit sequence'));
  const [nameInput, stepInput] = host.querySelectorAll<HTMLInputElement>('.bt-sequence-editor input[maxlength="80"]');
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(nameInput, name);
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    setValue.call(stepInput, '  Read sensor  ');
    stepInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(button('Save sequence'));
  expect(loadCommandSequences(identity)[1]).toMatchObject({ name: 'Calibration', steps: [{ name: 'Read sensor' }] });
  const label = chooser().textContent;
  await click(button('Delete sequence…'));
  await click(button('Delete sequence', prompt()!));
  expect(loadCommandSequences(identity)).toEqual([neighbor]);
  expect(label).toBe('#2 · Calibration · 1 step · Read sensor');
});

it.each(['Cancel', 'Escape'])('names the target, focuses Cancel and preserves storage and selection on %s', async (action) => {
  saveCommandSequences(identity, [selected, neighbor]);
  await render();
  expect(button('Delete sequence…').disabled).toBe(true);
  await selectFirst();
  const trigger = button('Delete sequence…');
  await click(trigger);
  expect(prompt()).not.toBeNull();
  expect(document.activeElement).toBe(button('Cancel', prompt()!));
  expect(chooser().disabled).toBe(true);
  expect(button('Edit sequence').disabled).toBe(true);
  expect(button('Run sequence').disabled).toBe(true);
  const writes = vi.spyOn(Storage.prototype, 'setItem');
  if (action === 'Cancel') await click(button('Cancel', prompt()!));
  else await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(prompt()).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(chooser().textContent).toContain('Calibration');
  expect(loadCommandSequences(identity)).toEqual([selected, neighbor]);
  expect(writes).not.toHaveBeenCalled();
});

it('deletes only the selected ID from the latest device library and frees a slot across remounts', async () => {
  const originals = [selected, neighbor, ...Array.from({ length: MAX_COMMAND_SEQUENCES - 2 }, (_, i) => sequence(`seq-${i}`, `Procedure ${i}`))];
  saveCommandSequences(identity, originals);
  saveCommandSequences(otherIdentity, [selected]);
  const preset = { id: selected.id, name: selected.name, ...command };
  saveCommandPresets(identity, [preset]);
  const snapshot = saveSessionWorkspace({ name: 'Bench', layout: 'tabs', sessionIdentities: [identity], selectedSessionIdentity: identity,
    connections: [{ identity, port: '/dev/ttyUSB0', baudRate: 115200, sessionName: 'Board', settings: defaultSerialConnectionSettings,
      lineEnding: 'lf', displayEncoding: 'utf8', showTimestamps: false, reconnectWhenDeviceReturns: false, sequences: originals, commands: [preset] }] });
  expect(snapshot.ok).toBe(true);
  await render();
  expect(button('New sequence').disabled).toBe(true);
  await selectFirst();
  await click(button('Delete sequence…'));
  const latest = [...originals.slice(0, -1), sequence('new-neighbor', 'Added elsewhere')];
  // Simulate a write the mounted panel has yet to hear about.
  localStorage.setItem(`baudtide.command-sequences.v1.${identity}`, JSON.stringify(latest));
  await click(button('Delete sequence', prompt()!));
  expect(loadCommandSequences(identity)).toEqual(latest.slice(1));
  expect(loadCommandSequences(otherIdentity)).toEqual([selected]);
  expect(loadCommandPresets(identity)).toEqual([preset]);
  expect(loadSessionWorkspaces().workspaces).toEqual(snapshot.ok ? [snapshot.workspace] : []);
  expect(chooser().textContent).toBe('Choose a saved sequence');
  expect(button('New sequence').disabled).toBe(false);
  await act(async () => root.unmount());
  root = createRoot(host);
  await render();
  await click(chooser());
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(MAX_COMMAND_SEQUENCES - 1);
  expect(host.textContent).toContain('Added elsewhere');
  expect(button('New sequence').disabled).toBe(false);
});

it('disables deletion while editing or running a sequence', async () => {
  saveCommandSequences(identity, [selected]);
  await render();
  await selectFirst();
  await click(button('Edit sequence'));
  expect(button('Delete sequence…').disabled).toBe(true);
  await click(button('Cancel'));
  await click(button('Run sequence'));
  expect(button('Stop sequence')).toBeDefined();
  expect(button('Delete sequence…').disabled).toBe(true);
  expect(loadCommandSequences(identity)).toEqual([selected]);
});

it.each([{ identity: otherIdentity }, { sessionId: 'session-b' }])('dismisses a pending deletion when terminal context changes (%j)', async (change) => {
  saveCommandSequences(identity, [selected]);
  saveCommandSequences(otherIdentity, [selected]);
  await render();
  await selectFirst();
  await click(button('Delete sequence…'));
  expect(prompt()).not.toBeNull();
  await render(change);
  expect(prompt()).toBeNull();
  await render({ identity, sessionId: 'session-a' });
  expect(prompt()).toBeNull();
  expect(loadCommandSequences(identity)).toEqual([selected]);
  expect(loadCommandSequences(otherIdentity)).toEqual([selected]);
});

it.each([
  { change: 'disappeared', latest: [neighbor] },
  { change: 'changed', latest: [sequence(selected.id, 'Renamed'), neighbor] },
])('does not write if the confirmed target $change', async ({ latest }) => {
  saveCommandSequences(identity, [selected, neighbor]);
  await render();
  await selectFirst();
  const label = chooser().textContent;
  await click(button('Delete sequence…'));
  await act(async () => saveCommandSequences(identity, latest));
  expect.soft(chooser().textContent).toBe(label);
  const writes = vi.spyOn(Storage.prototype, 'setItem');
  await click(button('Delete sequence', prompt()!));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('changed or was removed');
  expect(loadCommandSequences(identity)).toEqual(latest);
  expect(writes).not.toHaveBeenCalled();
});

it.each(['getItem', 'setItem'] as const)('retains the selected sequence and allows retry when %s fails', async (method) => {
  saveCommandSequences(identity, [selected, neighbor]);
  await render();
  await selectFirst();
  await click(button('Delete sequence…'));
  const failure = vi.spyOn(Storage.prototype, method).mockImplementationOnce(() => { throw new Error('Storage unavailable'); });
  await click(button('Delete sequence', prompt()!));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not delete');
  expect(chooser().textContent).toContain('Calibration');
  failure.mockRestore();
  expect(loadCommandSequences(identity)).toEqual([selected, neighbor]);
  await click(button('Delete sequence', prompt()!));
  expect(loadCommandSequences(identity)).toEqual([neighbor]);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});
