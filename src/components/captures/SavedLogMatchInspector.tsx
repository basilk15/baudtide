import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, LoaderCircle, TextSearch, X } from 'lucide-react';
import { readNativeSavedLogMatchContext, type SavedLogMatchContext } from '../../lib/serial/serial';
import './saved-log-match-inspector.css';

export type SavedLogMatchSelection = {
  path: string;
  name: string;
  fileName: string;
  query: string;
  offsets: readonly number[];
  matchCount: number;
};

type MatchResult = { request: { index: number }; context: SavedLogMatchContext } | { request: { index: number }; error: string };
type CopyFeedback = { context: SavedLogMatchContext; status: 'copying' | 'copied' | 'failed' };

function displaySerialText(text: string) {
  return text.replace(/\r\n?/g, '\n');
}

export function SavedLogMatchInspector({ selection, onClose, onRefresh }: {
  selection: SavedLogMatchSelection;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const { path, name, fileName, query, offsets, matchCount } = selection;
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const highlight = useRef<HTMLElement>(null);
  const [request, setRequest] = useState({ index: 0 });
  const [result, setResult] = useState<MatchResult | null>(null);
  const [copy, setCopy] = useState<CopyFeedback | null>(null);
  const offset = offsets[request.index];
  const current = result?.request === request ? result : null;
  const context = current && 'context' in current ? current.context : null;
  const copyStatus = copy?.context === context ? copy.status : null;

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => { if (element.open) element.close(); };
  }, []);

  useEffect(() => {
    let active = true;
    void readNativeSavedLogMatchContext(path, query, offset).then(
      (context) => { if (active) setResult({ request, context }); },
      (reason) => {
        if (active) setResult({ request, error: reason instanceof Error ? reason.message : 'Could not read the match context.' });
      },
    );
    return () => { active = false; };
  }, [path, query, offset, request]);

  useLayoutEffect(() => {
    const mark = highlight.current;
    if (!mark?.parentElement) return;
    const options: ScrollIntoViewOptions & { container: 'nearest' } = {
      block: 'center', inline: 'nearest', behavior: 'instant', container: 'nearest',
    };
    const reveal = () => mark.scrollIntoView?.(options);
    reveal();
    // Wrapping changes where the match lands when the window is resized.
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reveal);
    observer.observe(mark.parentElement);
    return () => observer.disconnect();
  }, [context]);

  function move(amount: number) {
    setRequest((current) => {
      const index = current.index + amount;
      return index >= 0 && index < offsets.length ? { index } : current;
    });
  }

  async function copyContext() {
    if (!context || copyStatus === 'copying') return;
    const attempt: CopyFeedback = { context, status: 'copying' };
    const finish = (status: CopyFeedback['status']) => setCopy((current) => current === attempt ? { context, status } : current);
    setCopy(attempt);
    try {
      await navigator.clipboard.writeText(context.before + context.matched + context.after);
      finish('copied');
    } catch {
      finish('failed');
    }
  }

  function dismiss() {
    dialog.current?.close();
    onClose();
  }

  return <dialog ref={dialog} className="bt-match-inspector" aria-labelledby="saved-log-match-title"
    onCancel={(event) => { event.preventDefault(); dismiss(); }} onKeyDown={(event) => event.stopPropagation()}>
    <header className="bt-match-header">
      <span className="bt-match-icon" aria-hidden="true"><TextSearch size={22} /></span>
      <div>
        <h2 id="saved-log-match-title">Match context</h2>
        <p><strong>{name}</strong>{fileName !== name && <span>{fileName}</span>}</p>
      </div>
      <button ref={closeButton} className="sd-secondary-button bt-match-icon-button" type="button" onClick={dismiss} aria-label="Close match context"><X size={18} /></button>
    </header>

    <div className="bt-match-toolbar">
      <div className="bt-match-query"><span>Search term</span><code>{query}</code></div>
      <div className="bt-match-navigation" role="group" aria-label="Navigate search matches">
        <button className="sd-secondary-button bt-match-icon-button" type="button" aria-disabled={request.index === 0} aria-label="Previous match" onClick={() => move(-1)}><ChevronLeft size={18} /></button>
        <span role="status">Match {request.index + 1} of {offsets.length}<small>{matchCount > offsets.length ? `${matchCount.toLocaleString()} found in searched data` : ''}</small></span>
        <button className="sd-secondary-button bt-match-icon-button" type="button" aria-disabled={request.index === offsets.length - 1} aria-label="Next match" onClick={() => move(1)}><ChevronRight size={18} /></button>
      </div>
    </div>

    <div className="bt-match-caption"><strong>Serial output</strong><span>Byte offset {offset.toLocaleString()}</span></div>
    <div className="bt-match-output" aria-busy={!current}>
      {context ? <pre tabIndex={0} aria-label="Serial output around the search match">{displaySerialText(context.before)}<mark ref={highlight}>{displaySerialText(context.matched)}</mark>{displaySerialText(context.after)}</pre>
        : current && 'error' in current
          ? <div className="bt-match-message"><p role="alert">{current.error}</p><button className="sd-secondary-button" type="button" onClick={() => { dialog.current?.close(); onRefresh(); }}>Refresh search</button></div>
          : <p className="bt-match-message" role="status"><LoaderCircle size={16} className="sd-spin" /> Reading serial output…</p>}
    </div>

    <footer className="bt-match-footer">
      <div>
        {context && <p>{context.hasEarlierBytes || context.hasLaterBytes ? 'Excerpt from the raw capture' : 'Full raw capture'}</p>}
        <p role="status">{copyStatus === 'copied' ? 'Excerpt copied.' : ''}</p>
        {copyStatus === 'failed' && <p role="alert">Clipboard unavailable. Select and copy the text manually.</p>}
      </div>
      <button className="sd-secondary-button" type="button" disabled={!context || copyStatus === 'copying'} onClick={() => void copyContext()}><Copy size={15} /> Copy excerpt</button>
    </footer>
  </dialog>;
}
