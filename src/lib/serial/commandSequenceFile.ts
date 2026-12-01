import { MAX_SEQUENCE_STEPS, normalizeCommandSequences, type CommandSequence } from './commandSequences';

const format = 'baudtide.command-sequence';
const version = 1;
const maxFileBytes = 2 * 1024 * 1024;

export function serializeCommandSequence(sequence: CommandSequence): string {
  const normalized = normalizeCommandSequences([sequence])?.[0];
  if (!normalized) throw new Error('This sequence could not be exported. Check its steps and try again.');
  return JSON.stringify({
    format,
    version,
    name: normalized.name,
    steps: normalized.steps.map(({ id, ...step }) => step),
  }, null, 2) + '\n';
}

export async function readCommandSequenceFile(file: Pick<Blob, 'size' | 'text'>): Promise<CommandSequence> {
  if (file.size > maxFileBytes) throw new Error('Choose a command sequence file of 2 MiB or less.');
  let contents: string;
  try {
    contents = await file.text();
  } catch {
    throw new Error('Could not read the sequence file. Try choosing it again.');
  }
  const formatError = 'Choose a version 1 BaudTide command sequence JSON file.';
  let data: unknown;
  try {
    data = JSON.parse(contents);
  } catch {
    throw new Error(formatError);
  }
  if (!data || typeof data !== 'object' || !('format' in data) || data.format !== format ||
    !('version' in data) || data.version !== version) throw new Error(formatError);

  const { name, steps } = data as { name?: unknown; steps?: unknown };
  const stepError = 'The file must contain a named sequence with valid commands, response checks, and timing.';
  if (!Array.isArray(steps) || steps.length > MAX_SEQUENCE_STEPS) throw new Error(stepError);
  const sequence = normalizeCommandSequences([{
    id: crypto.randomUUID(),
    name,
    steps: steps.map((step: unknown) => step && typeof step === 'object' ? { ...step, id: crypto.randomUUID() } : null),
  }])?.[0];
  if (!sequence) throw new Error(stepError);
  return sequence;
}
