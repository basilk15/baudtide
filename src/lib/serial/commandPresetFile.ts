import { MAX_COMMAND_PRESETS, normalizeCommandPresets, type SerialCommand } from './serialCommands';

const format = 'baudtide.command-presets';
const version = 1;
const maxBytes = 10 * 1024 * 1024;
const sizeError = 'Preset files are limited to 10 MiB. Export fewer commands at a time.';

export function serializeCommandPresets(commands: SerialCommand[]) {
  const normalized = normalizeCommandPresets(commands);
  if (!normalized?.length) throw new Error('Choose valid command presets to export.');
  const presets = normalized.map(({ name, payload, mode, lineEnding }) => ({ name, payload, mode, lineEnding }));
  const json = JSON.stringify({ format, version, presets }, null, 2) + '\n';
  if (new Blob([json]).size > maxBytes) throw new Error(sizeError);
  return json;
}

export async function readCommandPresetFile(file: Pick<Blob, 'size' | 'text'>) {
  if (file.size > maxBytes) throw new Error(sizeError);
  let contents: string;
  try { contents = await file.text(); }
  catch { throw new Error('Could not read the preset file. Try choosing it again.'); }

  const formatError = 'Choose a version 1 BaudTide command presets JSON file.';
  let data: unknown;
  try { data = JSON.parse(contents); }
  catch { throw new Error(formatError); }
  if (!data || typeof data !== 'object' || !('format' in data) || data.format !== format
    || !('version' in data) || data.version !== version) throw new Error(formatError);

  const entries = 'presets' in data ? data.presets : null;
  const presets = Array.isArray(entries) && entries.length <= MAX_COMMAND_PRESETS
    ? normalizeCommandPresets(entries.map(entry => entry && typeof entry === 'object' && !Array.isArray(entry)
      ? { id: crypto.randomUUID(), name: entry.name, payload: entry.payload, mode: entry.mode, lineEnding: entry.lineEnding } : null))
    : null;
  if (!presets?.length) throw new Error(`Choose a file with 1 to ${MAX_COMMAND_PRESETS} valid command presets.`);
  return presets;
}

// Hex sends ignore the text line ending. Preserve the original setting in the file.
export function presetImportNote(command: SerialCommand, saved: SerialCommand[], earlier: SerialCommand[]) {
  const same = (other: SerialCommand) => other.name === command.name && other.mode === command.mode
    && other.payload === command.payload && (command.mode === 'hex' || other.lineEnding === command.lineEnding);
  if (saved.some(same)) return 'Already saved';
  if (earlier.some(same)) return 'Duplicate in file';
  return '';
}
