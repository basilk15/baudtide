import { useId, useLayoutEffect, useMemo, useState } from 'react';
import { commandBytes, type SerialCommand } from '../../lib/serial/serialCommands';

type Draft = Pick<SerialCommand, 'payload' | 'mode' | 'lineEnding'>;

export function describePreset(command: Draft) {
  try {
    const count = commandBytes(command).length;
    const format = command.mode === 'hex' ? 'Hex · no ending'
      : `Text · ${command.lineEnding === 'none' ? 'no ending' : command.lineEnding.toUpperCase()}`;
    return {
      format: `${format} · ${count.toLocaleString()} ${count === 1 ? 'byte' : 'bytes'}`,
      payload: command.mode === 'text' ? JSON.stringify(command.payload) : command.payload,
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Invalid command.' };
  }
}

export function CommandPresetEditor({ preset, draft, disabled, onSave, onCancel }: {
  preset: SerialCommand;
  draft: Draft;
  disabled: boolean;
  onSave: (command: SerialCommand) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(preset.name);
  const [replace, setReplace] = useState(false);
  const group = useId();
  const saved = useMemo(() => describePreset(preset), [preset]);
  const different = draft.payload !== preset.payload || draft.mode !== preset.mode
    || (draft.mode === 'text' && draft.lineEnding !== preset.lineEnding);
  const current = useMemo(() => different && draft.payload.trim() ? describePreset(draft) : null, [different, draft]);
  // An opt-in applies only to the exact command reviewed, including its ending.
  useLayoutEffect(() => setReplace(false), [draft.payload, draft.mode, draft.lineEnding]);
  const renamed = !!name.trim() && name.trim() !== preset.name;
  const canSave = !disabled && !!name.trim() && (replace ? !!current?.format : renamed);

  return <form className="bt-preset-editor" aria-label="Edit command preset" onSubmit={event => {
    event.preventDefault();
    if (canSave) onSave({ ...(replace ? draft : preset), id: preset.id, name: name.trim() });
  }} onKeyDown={event => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
  }}>
    <label className="bt-preset-name">Preset name
      <input autoFocus required maxLength={80} value={name} onChange={event => setName(event.target.value)} />
    </label>
    <div className="bt-preset-choices">
      <div className="bt-preset-command" data-chosen={!replace}>
        <label>
          {current?.format && <input type="radio" name={group} checked={!replace} onChange={() => setReplace(false)} />}
          {current?.format ? 'Keep saved command' : 'Saved command'}
        </label>
        <span>{saved.format}</span>
        <code tabIndex={0}>{saved.payload}</code>
      </div>
      {current?.format && <div className="bt-preset-command" data-chosen={replace}>
        <label><input type="radio" name={group} checked={replace} onChange={() => setReplace(true)} />Use current draft</label>
        <span>{current.format}</span>
        <code tabIndex={0}>{current.payload}</code>
      </div>}
    </div>
    <div className="bt-preset-actions">
      {current?.error ? <p role="alert">Draft unavailable. {current.error}</p>
        : <p>{!replace && renamed ? 'Only the preset name will change.'
          : current ? 'Saving does not send a command.' : 'Edit the command above to replace the saved command.'}</p>}
      <button type="button" onClick={onCancel}>Cancel</button>
      <button type="submit" disabled={!canSave}>Save changes</button>
    </div>
  </form>;
}
