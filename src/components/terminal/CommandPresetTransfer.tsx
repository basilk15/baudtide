import { useEffect, useId, useMemo, useState } from 'react';
import { presetImportNote, readCommandPresetFile, serializeCommandPresets } from '../../lib/serial/commandPresetFile';
import { loadCommandPresets, MAX_COMMAND_PRESETS, saveCommandPresets, type SerialCommand } from '../../lib/serial/serialCommands';
import { describePreset } from './CommandPresetEditor';

export type PresetTransfer = { kind: 'import'; file: File } | { kind: 'export'; presets: SerialCommand[] };

function download(presets: SerialCommand[]) {
  const json = serializeCommandPresets(presets);
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = 'baudtide-command-presets.json';
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function CommandPresetTransfer({ transfer, identity, saved, disabled, onRefresh, onClose }: {
  transfer: PresetTransfer;
  identity: string;
  saved: SerialCommand[];
  disabled: boolean;
  onRefresh: (presets: SerialCommand[]) => void;
  onClose: (message: string) => void;
}) {
  const importing = transfer.kind === 'import';
  const listId = useId();
  const [commands, setCommands] = useState<SerialCommand[]>(importing ? [] : transfer.presets);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    if (transfer.kind !== 'import') return;
    let active = true;
    readCommandPresetFile(transfer.file).then(
      presets => { if (active) setCommands(presets); },
      reason => { if (active) setError(reason.message); },
    );
    return () => { active = false; };
  }, [transfer]);

  const rows = useMemo(() => commands.map((command, i) => {
    const earlier = commands.slice(0, i);
    const note = importing ? presetImportNote(command, saved, earlier) : '';
    const sharedName = importing && !note && [...saved, ...earlier].some(other => other.name === command.name);
    return { command, note, sharedName, ...describePreset(command) };
  }), [commands, importing, saved]);
  const available = rows.filter(row => !row.note).map(row => row.command);
  const chosen = available.filter(command => selected.includes(command.id));
  const all = chosen.length === available.length;
  const free = MAX_COMMAND_PRESETS - saved.length;
  const overLimit = importing && chosen.length > free;
  const canSubmit = !disabled && chosen.length > 0 && !overLimit;
  const count = `${chosen.length} ${chosen.length === 1 ? 'preset' : 'presets'}`;
  const slots = `${free} ${free === 1 ? 'slot' : 'slots'} free`;

  function submit() {
    if (!canSubmit) return;
    try {
      if (importing) {
        // A bench restore can replace this device's presets during review.
        const latest = loadCommandPresets(identity);
        if (JSON.stringify(latest) !== JSON.stringify(saved)) {
          onRefresh(latest);
          setSelected([]);
          setError('Saved presets changed. Review the updated list and select again.');
          return;
        }
        saveCommandPresets(identity, [...latest, ...chosen]);
        onClose(`Added ${count}. No commands sent.`);
      } else {
        download(chosen);
        onClose(`Started download for ${count}.`);
      }
    } catch (reason) {
      setError(importing ? 'Could not save the presets. Check local storage and try again.'
        : reason instanceof Error ? reason.message : 'Could not download presets.');
    }
  }

  return <form className="bt-preset-editor bt-preset-transfer" aria-label={importing ? 'Import presets' : 'Export presets'}
    onSubmit={event => { event.preventDefault(); submit(); }}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        onClose('');
      }
    }}>
    <div className="bt-preset-actions">
      <p>{importing ? 'Add presets to this device. Nothing is replaced or sent.'
        : 'Check for sensitive commands before sharing the JSON file.'}</p>
      {!!available.length && <button type="button" onClick={() => {
        setError('');
        setSelected(all ? [] : available.map(c => c.id));
      }}>
        {all ? 'Clear selection' : 'Select all'}
      </button>}
    </div>
    {commands.length > 0 ? <div className="bt-preset-list">
      {rows.map(({ command, note, sharedName, format, payload }, index) => {
        const checked = !note && selected.includes(command.id);
        const description = `${listId}-${index}`;
        return <div key={command.id} className="bt-preset-command" data-chosen={checked}>
          <div className="bt-preset-heading">
            <label><input type="checkbox" checked={checked} disabled={!!note} aria-describedby={description}
              onChange={() => {
                setError('');
                setSelected(ids => checked ? ids.filter(id => id !== command.id) : [...ids, command.id]);
              }} />
              {command.name}
            </label>
            <span id={description}>
              {note && `${note} · `}
              {sharedName && <strong>Same name, different command · </strong>}
              {format}
            </span>
          </div>
          <code tabIndex={0}>{payload}</code>
        </div>;
      })}
    </div> : !error && <p role="status">Reading presets…</p>}
    {error && <p role="alert" className="bt-preset-error">{error}</p>}
    <div className="bt-preset-actions">
      <p role="status" className={overLimit ? 'is-over-limit' : ''}>
        {commands.length > 0 && (available.length
          ? `${chosen.length} of ${available.length} selected${importing ? ` · ${slots}` : ''}${overLimit ? ' · Select fewer presets' : ''}`
          : 'All presets are already saved.')}
      </p>
      <button type="button" autoFocus onClick={() => onClose('')}>Cancel</button>
      {!!available.length && <button type="submit" disabled={!canSubmit}>{importing ? 'Add selected' : 'Download JSON'}</button>}
    </div>
  </form>;
}
