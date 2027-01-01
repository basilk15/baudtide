import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Download, Upload } from 'lucide-react';
import { CommandRepeater, commandBytes, loadCommandPresets, saveCommandPresets, MAX_COMMAND_PRESETS, MAX_REPEAT_SENDS, type SerialCommand } from '../../lib/serial/serialCommands';
import { ThemedSelect } from '../ui/ThemedSelect';
import { CommandPresetEditor } from './CommandPresetEditor';
import { CommandPresetTransfer, type PresetTransfer } from './CommandPresetTransfer';
import '../../styles/bench-tools.css';

type Props = {
  identity: string;
  stopRef: RefObject<(() => void) | null>;
  sessionId?: string;
  enabled: boolean;
  draft: Pick<SerialCommand, 'payload' | 'mode' | 'lineEnding'>;
  onLoad: (command: SerialCommand) => void;
  onSend: (command: SerialCommand) => Promise<void>;
  onRepeatingChange: (active: boolean) => void;
};

export function CommandPresetsPanel({ stopRef, identity, sessionId, enabled, draft, onLoad, onSend, onRepeatingChange }: Props) {
  const [presets, setPresets] = useState<SerialCommand[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ preset: SerialCommand; position: number } | null>(null);
  const [editError, setEditError] = useState('');
  const [transfer, setTransfer] = useState<PresetTransfer | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const importButton = useRef<HTMLButtonElement>(null);
  const exportButton = useRef<HTMLButtonElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const summary = useRef<HTMLElement>(null);
  const restoreFocus = useRef<'edit' | 'import' | 'export' | null>(null);
  const [interval, setInterval] = useState('1');
  const [limited, setLimited] = useState(false);
  const [count, setCount] = useState('10');
  const [completed, setCompleted] = useState(0);
  const [repeating, setRepeating] = useState(false);
  const [status, setStatus] = useState('');
  const [readable, setReadable] = useState(true);
  const repeater = useRef(new CommandRepeater());
  const onRepeatingChangeRef = useRef(onRepeatingChange);
  onRepeatingChangeRef.current = onRepeatingChange;
  const stop = () => { repeater.current.stop(); setRepeating(false); onRepeatingChangeRef.current(false); };
  stopRef.current = stop;
  useLayoutEffect(() => {
    stop();
    return () => { repeater.current.stop(); onRepeatingChangeRef.current(false); };
  }, [identity, sessionId, enabled]);
  useLayoutEffect(() => {
    setEditing(null);
    setEditError('');
    setTransfer(null);
    restoreFocus.current = null;
  }, [identity, sessionId]);
  useLayoutEffect(() => {
    if (!editing && !transfer && restoreFocus.current) {
      const button = { edit: editButton, import: importButton, export: exportButton }[restoreFocus.current].current;
      restoreFocus.current = null;
      (button && !button.disabled ? button : summary.current)?.focus();
    }
  }, [editing, transfer]);
  useEffect(() => {
    const reload = () => {
      try { setPresets(loadCommandPresets(identity)); setReadable(true); }
      catch { setPresets([]); setReadable(false); setStatus('Command storage is unavailable or damaged. Existing presets have been preserved.'); }
    };
    setSelectedId(''); setName(''); setStatus(''); reload();
    const changed = (event: Event) => { if ((event as CustomEvent<string>).detail === identity) reload(); };
    window.addEventListener('baudtide:command-presets', changed);
    return () => window.removeEventListener('baudtide:command-presets', changed);
  }, [identity]);

  const selectedIndex = presets.findIndex(p => p.id === selectedId);
  const selected = presets[selectedIndex];
  const closeEditor = () => {
    restoreFocus.current = 'edit';
    setEditing(null);
    setEditError('');
  };
  const update = (command: SerialCommand) => {
    if (!editing || !readable || repeating) return;
    try {
      // Bench restoration or another terminal can change this library while
      // the editor is open. Preserve other entries and reject a stale edit.
      const latest = loadCommandPresets(identity);
      const index = latest.findIndex(p => p.id === editing.preset.id);
      if (index < 0 || JSON.stringify(latest[index]) !== JSON.stringify(editing.preset)) {
        setPresets(latest);
        setSelectedId('');
        closeEditor();
        setStatus('This preset changed or was removed. Select it again to review the latest command.');
        return;
      }
      latest[index] = command;
      saveCommandPresets(identity, latest);
      closeEditor();
      setStatus(`Updated ${command.name}.`);
    } catch {
      setEditError('Could not update the preset. Check local storage and try again.');
    }
  };
  const save = () => {
    try {
      if (!name.trim()) throw new Error('Give this command a name.');
      commandBytes(draft);
      const command: SerialCommand = { ...draft, id: crypto.randomUUID(), name: name.trim() };
      saveCommandPresets(identity, [...loadCommandPresets(identity), command]);
      setSelectedId(command.id); setName(''); setStatus(`Saved ${command.name}.`);
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not save the command.'); }
  };
  const remove = () => {
    if (!selected || !window.confirm(`Delete command preset “${selected.name}”?`)) return;
    try { saveCommandPresets(identity, loadCommandPresets(identity).filter((p) => p.id !== selectedId)); setSelectedId(''); setStatus(`Deleted ${selected.name}.`); }
    catch { setStatus('Could not delete the preset. Existing presets have been preserved.'); }
  };
  const start = () => {
    try {
      commandBytes(draft);
      const command: SerialCommand = { ...draft, id: 'repeat', name: 'Repeated command' };
      const intervalMs = Number(interval) * 1000;
      const total = Number(count);
      setStatus(''); setCompleted(0); setRepeating(true); onRepeatingChangeRef.current(true);
      repeater.current.start(() => onSend(command), intervalMs, (error) => {
        setRepeating(false); onRepeatingChangeRef.current(false);
        setStatus(`Repeat stopped: ${error instanceof Error ? error.message : 'send failed'}`);
      }, limited ? {
        total,
        onProgress: (sent) => {
          setCompleted(sent);
          if (sent === total) {
            stop();
            setStatus(total === 1 ? 'Completed one send.' : `Completed ${total} sends.`);
          }
        },
      } : undefined);
    } catch (error) { stop(); setStatus(error instanceof Error ? error.message : 'Could not start repeating.'); }
  };
  return <div className="bt-command-tools" aria-label="Command presets and repeat sending">
    <details onToggle={event => {
      if (!event.currentTarget.open) { setEditing(null); setEditError(''); setTransfer(null); }
    }}>
      <summary ref={summary}>{editing ? `Editing preset #${editing.position} · ${editing.preset.name}`
        : transfer ? transfer.kind === 'import' ? 'Import command presets' : 'Export command presets'
        : <>Command presets {presets.length > 0 && <span>({presets.length})</span>}</>}</summary>
      {transfer ? <CommandPresetTransfer transfer={transfer} identity={identity} saved={presets} disabled={!readable || repeating}
        onRefresh={setPresets}
        onClose={message => {
          restoreFocus.current = transfer.kind;
          setTransfer(null);
          if (message) setStatus(message);
        }} /> : editing ? <>
        <CommandPresetEditor preset={editing.preset} draft={draft} disabled={!readable || repeating} onSave={update} onCancel={closeEditor} />
        {editError && <p className="bt-preset-error" role="alert">{editError}</p>}
      </> : <>
        <div className="bt-command-controls">
          {presets.length > 0 && <div className="bt-preset-row">
            <ThemedSelect compact announceSelection menuPlacement="top" label="Saved command" value={selectedId} placeholder="Choose a saved command"
              options={presets.map((p, index) => ({ value: p.id, label: `#${index + 1} · ${p.name} · ${p.mode}` }))}
              onChange={(id) => {
                stop();
                setSelectedId(id);
                const command = presets.find((p) => p.id === id);
                if (command) { onLoad(command); setStatus(`Loaded ${command.name}. Press Send to transmit.`); }
              }} />
            {selected && <>
              <button ref={editButton} type="button" disabled={!readable || repeating}
                onClick={() => { setEditing({ preset: selected, position: selectedIndex + 1 }); setStatus(''); }}>Edit preset</button>
              <button type="button" onClick={remove} disabled={!readable || repeating}>Delete preset…</button>
            </>}
          </div>}
          {presets.length < MAX_COMMAND_PRESETS ? <div className="bt-preset-row">
            <label className="bt-preset-name">Preset name<input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} placeholder="e.g. Read calibration" /></label>
            <button type="button" onClick={save} disabled={!readable || !draft.payload.trim() || !name.trim() || repeating}>Save current command</button>
          </div> : <p>All {MAX_COMMAND_PRESETS} slots are used. Select a preset to edit or delete it.</p>}
        </div>
        {readable && <div className="bt-preset-actions bt-preset-files">
          <p>{presets.length ? 'Share presets as JSON' : 'Save text or hex commands with their line ending. Bench setups include saved presets.'}</p>
          <input hidden ref={fileInput} key={JSON.stringify([identity, sessionId])} type="file" accept=".json,application/json"
            aria-label="Command presets file" onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file && !repeating && summary.current?.closest('details')?.open) {
                setStatus('');
                setTransfer({ kind: 'import', file });
              }
            }} />
          {presets.length < MAX_COMMAND_PRESETS && <button type="button" ref={importButton} disabled={repeating}
            onClick={() => fileInput.current?.click()}><Upload size={15} aria-hidden="true" />Import presets</button>}
          {presets.length > 0 && <button type="button" ref={exportButton} disabled={repeating}
            onClick={() => { setStatus(''); setTransfer({ kind: 'export', presets }); }}>
            <Download size={15} aria-hidden="true" />Export presets</button>}
        </div>}
      </>}
    </details>
    <div className={`bt-command-repeat${repeating ? ' is-running' : ''}`}>
      <label>Repeat every<input type="number" min="0.1" max="3600" step="0.1" value={interval} onChange={(event) => setInterval(event.target.value)} disabled={repeating} /> seconds</label>
      <div className="bt-repeat-limit">
        <label><input type="checkbox" checked={limited} disabled={repeating} onChange={(event) => setLimited(event.target.checked)} />Limit sends</label>
        {limited && <input type="number" aria-label="Total sends" min="1" max={MAX_REPEAT_SENDS} step="1" disabled={repeating}
          value={count} onChange={(event) => setCount(event.target.value)} />}
      </div>
      {repeating ? <button type="button" className="bt-repeat-stop" onClick={() => { stop(); setStatus('Repeat stopped.'); }}>Stop repeating</button>
        : <button type="button" onClick={start} disabled={!enabled || !draft.payload.trim()}>Start repeating</button>}
      <span>{repeating
        ? limited ? `${completed} of ${Number(count)} sent · Stop cancels remaining sends.` : 'Sending the fixed command. Stop remains available during a write.'
        : limited ? 'Includes the first send. Stops on error, disconnect or hiding this terminal.' : 'Stops on disconnect, send error, or hiding this terminal. Never starts automatically.'}</span>
    </div>
    {status && <p role="status">{status}</p>}
  </div>;
}
