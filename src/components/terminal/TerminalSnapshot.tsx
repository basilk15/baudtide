import { memo, useMemo, useState } from 'react';
import { Copy, Download, X } from 'lucide-react';
import type { MonitorLine } from './LiveMonitor';

export type DisplaySnapshot = {
  lines: readonly MonitorLine[];
  paused: boolean;
  filtered: boolean;
  timestamps: boolean;
  createdAt: Date;
};

export const TerminalSnapshot = memo(function TerminalSnapshot({ snapshot, onClose }: {
  snapshot: DisplaySnapshot;
  onClose: () => void;
}) {
  const [timestamps, setTimestamps] = useState(snapshot.timestamps);
  const [copying, setCopying] = useState(false);
  const [status, setStatus] = useState('');
  const text = useMemo(() => snapshot.lines.map((line) =>
    timestamps ? `[${line.timestamp}] ${line.text}\n` : `${line.text}\n`).join(''), [snapshot, timestamps]);

  const copy = async () => {
    setCopying(true);
    setStatus('');
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Snapshot copied.');
    } catch {
      setStatus('Clipboard unavailable. Select the text above to copy it manually.');
    } finally {
      setCopying(false);
    }
  };

  const download = () => {
    try {
      const link = document.createElement('a');
      link.download = `baudtide-${snapshot.createdAt.toISOString().replace(/[:.]/g, '-')}.txt`;
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      link.href = url;
      try {
        document.body.append(link);
        link.click();
        setStatus('Download requested.');
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch {
      setStatus('Could not download this snapshot. Try copying the text instead.');
    }
  };

  return <section className="bt-snapshot" aria-label="Display snapshot" onKeyDown={(event) => {
    if (event.key === 'Escape') onClose();
  }}>
    <header>
      <strong>Display snapshot</strong>
      <span>{snapshot.lines.length} {snapshot.lines.length === 1 ? 'line' : 'lines'}{snapshot.filtered && ' · filtered'}{snapshot.paused && ' · paused'}</span>
      <button type="button" autoFocus className="sd-monitor-icon-button" aria-label="Close snapshot" onClick={onClose}><X size={16} /></button>
    </header>
    <p>Frozen copy of the displayed lines. Check for sensitive data, including sent commands, before sharing.</p>
    <pre tabIndex={0} aria-label="Snapshot text">{text}</pre>
    <footer>
      <label><input type="checkbox" checked={timestamps} disabled={copying}
        onChange={(event) => { setTimestamps(event.target.checked); setStatus(''); }} />Include timestamps</label>
      <button type="button" className="sd-monitor-secondary" disabled={copying} onClick={copy}><Copy size={15} />Copy snapshot</button>
      <button type="button" className="sd-monitor-secondary" disabled={copying} onClick={download}><Download size={15} />Save TXT</button>
    </footer>
    {status && <p role="status">{status}</p>}
  </section>;
});
