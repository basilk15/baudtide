import { expect, it, vi } from 'vitest';
import { readCommandPresetFile, serializeCommandPresets } from './commandPresetFile';
import { MAX_COMMAND_PRESETS } from './serialCommands';

const text = { id: 'local-id', name: 'Probe', payload: 'TEMP °C', mode: 'text', lineEnding: 'crlf' } as const;
const hex = { ...text, id: 'hex-id', name: 'Sync', mode: 'hex', payload: '0xfe, 04' } as const;
const file = JSON.parse(serializeCommandPresets([text, hex]));

it('exchanges only the command fields and assigns new local IDs on every import', async () => {
  const source = { ...text, port: '/dev/ttyUSB0', sessionId: 'device' };
  const json = serializeCommandPresets([source, hex]);
  expect(JSON.parse(json)).toEqual({ format: 'baudtide.command-presets', version: 1,
    presets: [text, hex].map(({ name, payload, mode, lineEnding }) => ({ name, payload, mode, lineEnding })) });
  const blob = new Blob([JSON.stringify({ ...file, presets: [source, hex] })]);
  const first = await readCommandPresetFile(blob);
  const second = await readCommandPresetFile(blob);
  expect(new Set([text, hex, ...first, ...second].map(c => c.id)).size).toBe(6);
  expect(serializeCommandPresets(first)).toEqual(json);
  expect(first[0]).not.toHaveProperty('port');
});

it.each(['{', 'null', JSON.stringify({ ...file, format: 'baudtide.command-sequence' }),
  JSON.stringify({ ...file, version: 2 })])('rejects malformed or incompatible files', async json => {
  await expect(readCommandPresetFile(new Blob([json]))).rejects.toThrow('version 1');
});

it('rejects the entire set if any command is invalid or the count is out of range', async () => {
  for (const presets of [[], [text, null], [text, { ...hex, payload: 'zz' }], [text, { ...text, lineEnding: 'bad' }],
    [text, { ...text, payload: 'A'.repeat(65536) }], Array(MAX_COMMAND_PRESETS + 1).fill(text)]) {
    await expect(readCommandPresetFile(new Blob([JSON.stringify({ ...file, presets })]))).rejects.toThrow('valid command presets');
  }
});

it('bounds reads before decoding and reports unavailable files', async () => {
  const read = vi.fn().mockRejectedValue(new Error());
  await expect(readCommandPresetFile({ size: 10 * 1024 * 1024 + 1, text: read })).rejects.toThrow('10 MiB');
  expect(read).not.toHaveBeenCalled();
  await expect(readCommandPresetFile({ size: 10, text: read })).rejects.toThrow('Could not read');
});
