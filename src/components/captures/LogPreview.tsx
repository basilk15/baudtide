import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { AlertTriangle, CaseSensitive, ChevronDown, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, ChevronUp, Copy, FileText, FolderOpen, Search, X } from 'lucide-react';
import { previewMatches } from '../../lib/captures/previewSearch';
import { readNativeSavedLog, type SavedLog, type SavedLogContent } from '../../lib/serial/serial';

function lineBreaks(text: string, end: number) {
  let count = 0;
  for (let i = 0; i < end; i++) {
    if (text[i] === '\n' || (text[i] === '\r' && text[i + 1] !== '\n')) count++;
  }
  return count;
}

// Keep the whole preview selectable while Chromium defers off-screen
// wrapping. A single-line search can never straddle a block boundary.
function previewBlocks(text: string) {
  const blocks = [];
  let firstLine = 1;
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf('\n', start + 8192);
    const end = newline < 0 ? text.length : newline + 1;
    const block = text.slice(start, end);
    const breaks = lineBreaks(block, block.length);
    const lines = breaks + (block.endsWith('\n') ? 0 : 1);
    blocks.push({ start, end, text: block, firstLine, lines });
    firstLine += breaks;
    start = end;
  }
  return blocks;
}

type LogPreviewProps = {
  log: SavedLog & SavedLogContent;
  size: string;
  initialQuery: string;
  onPage: (content: SavedLogContent) => void;
  onClose: () => void;
  onVisualize: () => void;
  copy: (value: string, message: string) => void;
};

// Limit scrolling to the log pane even when the outer dialog also scrolls.
const scrollOptions = { block: 'center', inline: 'nearest', container: 'nearest' } as const;

export function LogPreview({ log, size, initialQuery, onPage, onClose, onVisualize, copy }: LogPreviewProps) {
  const [query, setQuery] = useState(initialQuery);
  const [matchCase, setMatchCase] = useState(false);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const highlight = useRef<HTMLElement>(null);
  const pane = useRef<HTMLPreElement>(null);
  const range = log.truncated ? log.preview : undefined;
  const statusId = useId();
  const blocks = useMemo(() => previewBlocks(log.text), [log.text]);
  const matches = useMemo(() => previewMatches(log.text, query, matchCase), [log.text, query, matchCase]);
  const offset = matches[index];
  const active = blocks.find(block => offset >= block.start && offset < block.end);
  const line = active && active.firstLine + lineBreaks(active.text, offset - active.start);

  useLayoutEffect(() => { input.current?.select(); }, []);
  useLayoutEffect(() => {
    if (pane.current) pane.current.scrollTop = 0;
  }, [log.preview]);
  useLayoutEffect(() => {
    highlight.current?.scrollIntoView?.(scrollOptions);
  }, [offset, query, matchCase, log.preview]);

  function move(delta: number) {
    if (matches.length === 1) highlight.current?.scrollIntoView?.(scrollOptions);
    else if (matches.length) setIndex(i => (i + matches.length + delta) % matches.length);
  }

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    } else if (event.key === 'F3' || (event.key === 'Enter' && event.target === input.current)) {
      event.preventDefault();
      move(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Tab') {
      const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input, [tabindex="0"]');
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.target === event.currentTarget || (event.shiftKey ? event.target === first : event.target === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
  }

  return <div className="sd-log-preview-backdrop" role="presentation" onMouseDown={event => { event.preventDefault(); onClose(); }}>
    <section className="sd-log-preview" role="dialog" aria-modal="true" tabIndex={-1} aria-label={`${log.sessionName} log preview`}
      onMouseDown={event => event.stopPropagation()} onKeyDown={handleKey}>
      <header>
        <div>
          <h2>{log.sessionName}</h2>
          <span>Raw log preview · {log.port ?? log.fileName} · {size}</span>
        </div>
        <button type="button" className="sd-saved-log-copy" aria-label="Close preview" autoFocus={!log.text} onClick={onClose}><X size={18} /></button>
      </header>
      {range ? <PreviewPages path={log.path} range={range} onPage={content => {
        setIndex(0);
        onPage(content);
        if (!content.truncated) (content.text ? input.current : pane.current)?.focus();
      }} /> : log.truncated && <div className="sd-log-preview-note"><AlertTriangle size={16} aria-hidden="true" />
        Preview and search are limited to the first 1 MB.
      </div>}
      {log.text && <div className="bt-preview-find">
        <div className="bt-preview-field">
          <Search size={16} aria-hidden="true" />
          <input ref={input} autoFocus aria-label="Find in preview" aria-describedby={statusId} placeholder={range ? 'Find on this page' : 'Find in preview'} autoComplete="off"
            spellCheck={false} value={query} onChange={event => { setQuery(event.target.value); setIndex(0); }} />
          {query && <button type="button" aria-label="Clear preview search" title="Clear search"
            onClick={() => { setQuery(''); setIndex(0); input.current?.focus(); }}><X size={16} /></button>}
          <button type="button" aria-label="Match case" title="Match case" aria-pressed={matchCase}
            onClick={() => { setMatchCase(!matchCase); setIndex(0); }}><CaseSensitive size={19} /></button>
        </div>
        <span id={statusId} role="status" aria-atomic="true">{query && (active
          ? `${range ? 'Page line' : 'Line'} ${line} · ${index + 1} of ${matches.length}`
          : range ? 'No matches on this page' : 'No matches in preview')}</span>
        <button type="button" aria-label="Previous match" title="Previous match (Shift+Enter)" disabled={!matches.length}
          onClick={() => move(-1)}><ChevronUp size={18} /></button>
        <button type="button" aria-label="Next match" title="Next match (Enter)" disabled={!matches.length}
          onClick={() => move(1)}><ChevronDown size={18} /></button>
      </div>}
      <pre ref={pane} tabIndex={0} aria-label="Raw log text">{log.text ? blocks.map(block => {
        const start = offset - block.start;
        return <span key={block.start} style={{ containIntrinsicBlockSize: `auto ${block.lines}lh` }}>
          {block === active ? <>
            {block.text.slice(0, start)}
            <mark ref={highlight}>{block.text.slice(start, start + query.length)}</mark>
            {block.text.slice(start + query.length)}
          </> : block.text}
        </span>;
      }) : 'The capture has not received any bytes yet.'}</pre>
      <footer>
        <code title={log.path}>{log.path}</code>
        <div>
          <button className="sd-secondary-button" type="button" onClick={() => copy(log.path, 'Log file path copied.')}><FolderOpen size={15} /> Copy path</button>
          <button className="sd-secondary-button" type="button" onClick={onVisualize}><FileText size={15} /> Open in Visualize</button>
          <button className="sd-primary-button" type="button" onClick={() => copy(log.text, range ? `Page ${range.page + 1} copied.` : 'Preview text copied.')}>
            <Copy size={15} /> {range ? 'Copy page' : 'Copy preview'}
          </button>
        </div>
      </footer>
    </section>
  </div>;
}

function PreviewPages({ path, range, onPage }: {
  path: string;
  range: NonNullable<SavedLogContent['preview']>;
  onPage: LogPreviewProps['onPage'];
}) {
  const { page, pageSize, totalBytes, startByte, endByte } = range;
  const count = Math.ceil(totalBytes / pageSize);
  const [pending, setPending] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<string | null>(null);
  const target = useRef<HTMLInputElement>(null);
  const busy = pending !== null;
  const bytes = `Bytes ${(startByte + 1).toLocaleString()}–${endByte.toLocaleString()}`;

  async function load(next: number) {
    if (busy || !Number.isInteger(next) || next < 0 || next >= count) return;
    setDraft(null);
    setError('');
    if (next === page) return;
    setPending(next);
    try {
      const content = await readNativeSavedLog(path, next * pageSize);
      onPage(content);
    } catch {
      setError('Could not read that page. Check the capture file and try again.');
    } finally {
      setPending(null);
    }
  }

  function pageButton(label: string, next: number, Icon: typeof ChevronLeft) {
    const disabled = busy || next === page || next < 0 || next >= count;
    return <button type="button" aria-label={label} title={label} aria-disabled={disabled}
      onClick={() => { if (!disabled) void load(next); }}><Icon size={17} /></button>;
  }

  return <>
    <div className="bt-preview-pages">
      <span aria-live="polite" aria-atomic="true" title="Adjacent pages overlap slightly to keep search matches intact.">
        {pending !== null ? `Loading page ${pending + 1}…` : draft !== null ? `Page ${page + 1} · ${bytes}` : bytes}
      </span>
      <form aria-label="Preview pages" onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setDraft(null);
      }} onSubmit={event => {
        event.preventDefault();
        target.current?.focus();
        void load(Number(draft ?? page + 1) - 1);
      }}>
        {pageButton('First page', 0, ChevronFirst)}
        {pageButton('Previous page', page - 1, ChevronLeft)}
        <label>{draft === null ? 'Page' : 'Go to'} <input ref={target} type="number" min={1} max={count} required readOnly={busy}
          aria-label="Preview page number"
          value={draft ?? page + 1} onChange={event => setDraft(event.target.value)}
          onFocus={event => event.currentTarget.select()}
          onKeyDown={event => {
            if (draft !== null && event.key === 'Escape') {
              event.stopPropagation();
              setDraft(null);
            }
          }} /> of {count}</label>
        {draft !== null && <button type="submit">Go</button>}
        {pageButton('Next page', page + 1, ChevronRight)}
        {pageButton('Last page', count - 1, ChevronLast)}
      </form>
    </div>
    {error && <p className="bt-preview-error" role="alert">{error}</p>}
  </>;
}
