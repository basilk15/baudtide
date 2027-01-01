import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { AlertTriangle, CaseSensitive, ChevronDown, ChevronUp, Copy, FileText, FolderOpen, Search, X } from 'lucide-react';
import { previewMatches } from '../../lib/captures/previewSearch';
import type { SavedLog, SavedLogContent } from '../../lib/serial/serial';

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
  onClose: () => void;
  onVisualize: () => void;
  copy: (value: string, message: string) => void;
};

// Limit scrolling to the log pane even when the outer dialog also scrolls.
const scrollOptions = { block: 'center', inline: 'nearest', container: 'nearest' } as const;

export function LogPreview({ log, size, initialQuery, onClose, onVisualize, copy }: LogPreviewProps) {
  const [query, setQuery] = useState(initialQuery);
  const [matchCase, setMatchCase] = useState(false);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const highlight = useRef<HTMLElement>(null);
  const statusId = useId();
  const blocks = useMemo(() => previewBlocks(log.text), [log.text]);
  const matches = useMemo(() => previewMatches(log.text, query, matchCase), [log.text, query, matchCase]);
  const offset = matches[index];
  const active = blocks.find(block => offset >= block.start && offset < block.end);
  const line = active && active.firstLine + lineBreaks(active.text, offset - active.start);

  useLayoutEffect(() => { input.current?.select(); }, []);
  useLayoutEffect(() => {
    highlight.current?.scrollIntoView?.(scrollOptions);
  }, [offset, query, matchCase]);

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
      {log.truncated && <div className="sd-log-preview-note"><AlertTriangle size={16} aria-hidden="true" />
        Preview and search are limited to the first 1 MB.
      </div>}
      {log.text && <div className="bt-preview-find">
        <div className="bt-preview-field">
          <Search size={16} aria-hidden="true" />
          <input ref={input} autoFocus aria-label="Find in preview" aria-describedby={statusId} placeholder="Find in preview" autoComplete="off"
            spellCheck={false} value={query} onChange={event => { setQuery(event.target.value); setIndex(0); }} />
          {query && <button type="button" aria-label="Clear preview search" title="Clear search"
            onClick={() => { setQuery(''); setIndex(0); input.current?.focus(); }}><X size={16} /></button>}
          <button type="button" aria-label="Match case" title="Match case" aria-pressed={matchCase}
            onClick={() => { setMatchCase(!matchCase); setIndex(0); }}><CaseSensitive size={19} /></button>
        </div>
        <span id={statusId} role="status" aria-atomic="true">{query && (active
          ? `Line ${line} · ${index + 1} of ${matches.length}` : 'No matches in preview')}</span>
        <button type="button" aria-label="Previous match" title="Previous match (Shift+Enter)" disabled={!matches.length}
          onClick={() => move(-1)}><ChevronUp size={18} /></button>
        <button type="button" aria-label="Next match" title="Next match (Enter)" disabled={!matches.length}
          onClick={() => move(1)}><ChevronDown size={18} /></button>
      </div>}
      <pre tabIndex={0} aria-label="Raw log text">{log.text ? blocks.map(block => {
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
          <button className="sd-primary-button" type="button" onClick={() => copy(log.text, 'Preview text copied.')}><Copy size={15} /> Copy preview</button>
        </div>
      </footer>
    </section>
  </div>;
}
