import { memo, useId, useMemo, useRef, useState } from 'react';
import { Binary, History } from 'lucide-react';
import { commandBytes, formatHexBytes, type SerialCommand } from '../../lib/serial/serialCommands';

type Draft = Pick<SerialCommand, 'payload' | 'mode' | 'lineEnding'>;
type Props = {
  inputId: string;
  draft: Draft;
  history: readonly string[];
  disabled: boolean;
  onRecall: (payload: string) => void;
};

function BytePreview({ draft }: { draft: Draft }) {
  // Only encode on demand, and render a single text node even at the write limit.
  const preview = useMemo(() => {
    if (!draft.payload) return null;
    try {
      const bytes = commandBytes(draft);
      return { count: bytes.length, text: formatHexBytes(bytes) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Invalid command.' };
    }
  }, [draft]);
  if (!preview) return <p>Enter a command to inspect its bytes before sending.</p>;
  if ('error' in preview) return <p role="alert">{preview.error}</p>;
  const format = draft.mode === 'hex' ? 'Hex · no added ending'
    : `UTF-8 · ${draft.lineEnding === 'none' ? 'no ending' : draft.lineEnding.toUpperCase()}`;
  return <>
    <strong>{preview.count.toLocaleString()} {preview.count === 1 ? 'byte' : 'bytes'} · {format}</strong>
    <code className="bt-byte-preview" tabIndex={0}>{preview.text}</code>
  </>;
}

function HistorySearch({ history, mode, disabled, onRecall }: Pick<Props, 'history' | 'disabled' | 'onRecall'> & { mode: Draft['mode'] }) {
  const [query, setQuery] = useState('');
  const needle = query.toLowerCase();
  const results = useMemo(() => history.filter((entry) => !needle || entry.toLowerCase().includes(needle)).reverse(), [history, needle]);
  return <>
    <input autoFocus type="search" aria-label="Search command history" value={query} maxLength={256}
      onChange={(event) => setQuery(event.target.value)} placeholder={`Search this session’s ${mode} commands`} />
    {!results.length ? <p>{history.length ? 'No commands match this search.' : `No ${mode} commands sent in this session.`}</p>
      : <>
        <p>Newest first. Load a command to edit it{mode === 'text' ? ' with the current line ending' : ''}.</p>
        <ol className="bt-history-results">
          {results.map((payload, index) => <li key={index}>
            <button type="button" disabled={disabled} onClick={() => onRecall(payload)}>
              <code>{JSON.stringify(payload.slice(0, 200)).slice(1, -1)}{payload.length > 200 && '…'}</code><span>Load</span>
            </button>
          </li>)}
        </ol>
      </>}
  </>;
}

export const CommandInspector = memo(function CommandInspector({ inputId, draft, history, disabled, onRecall }: Props) {
  const [panel, setPanel] = useState<'history' | 'bytes' | null>(null);
  const panelId = useId();
  const historyButton = useRef<HTMLButtonElement>(null);
  const bytesButton = useRef<HTMLButtonElement>(null);
  return <section className="bt-command-inspector" onKeyDown={(event) => {
    if (event.key === 'Escape' && panel) {
      (panel === 'history' ? historyButton : bytesButton).current?.focus();
      setPanel(null);
    }
  }}>
    <div className="bt-inspector-heading">
      <label htmlFor={inputId}>Send {draft.mode === 'hex' ? 'hex bytes' : 'text'}</label>
      <button ref={historyButton} type="button" aria-expanded={panel === 'history'} aria-controls={panel ? panelId : undefined}
        onClick={() => setPanel(panel === 'history' ? null : 'history')}><History size={15} />History ({history.length})</button>
      <button ref={bytesButton} type="button" aria-expanded={panel === 'bytes'} aria-controls={panel ? panelId : undefined}
        onClick={() => setPanel(panel === 'bytes' ? null : 'bytes')}><Binary size={15} />Preview bytes</button>
    </div>
    {panel && <div id={panelId} className="bt-inspector-body">
      {panel === 'bytes' ? <BytePreview draft={draft} /> :
        <HistorySearch key={draft.mode} mode={draft.mode} history={history} disabled={disabled} onRecall={(payload) => {
          // A single-line input cannot show embedded line endings from a sequence.
          setPanel(/[\r\n]/u.test(payload) ? 'bytes' : null);
          onRecall(payload);
        }} />}
    </div>}
  </section>;
});
