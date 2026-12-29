import { useCallback, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Radio, ShieldCheck, Smartphone, TerminalSquare } from 'lucide-react';
import { WorkspaceStart } from '../ui/WorkspaceStart';
import { MobileCompanionPreview } from './MobileCompanionPreview';
import { MobileSharePanel, type MobileSharePanelState, WorkspaceMobileSharePanel } from './MobileSharePanel';
import type { MonitorConnectionState } from '../terminal/LiveMonitor';
import './mobile-share-screen.css';
import './mobile-share-rails.css';

export type MobileShareSession = {
  id: string;
  sessionName: string;
  port: string;
  native: boolean;
  connectionState: MonitorConnectionState;
};

type MobileShareScreenProps = {
  nativeEnabled: boolean;
  sessions: MobileShareSession[];
  selectedSessionId: string | null;
  onRequestConnection?: () => void;
  onSelectSession: (sessionId: string) => void;
};

function connectionLabel(state: MonitorConnectionState) {
  if (state === 'connected') return 'Connected';
  if (state === 'reconnecting') return 'Reconnecting';
  if (state === 'error') return 'Needs attention';
  return 'Disconnected';
}

export function MobileShareScreen({ nativeEnabled, sessions, selectedSessionId, onSelectSession, onRequestConnection }: MobileShareScreenProps) {
  const selectedSession = sessions.find((session) => session.id === selectedSessionId);
  const activeSessionCount = sessions.filter((session) => session.native && session.connectionState === 'connected').length;
  const [terminalShare, setTerminalShare] = useState<{ sessionId: string | null; state: MobileSharePanelState } | null>(null);
  const [workspaceShareState, setWorkspaceShareState] = useState<MobileSharePanelState | null>(null);
  const onTerminalShareStateChange = useCallback((state: MobileSharePanelState) => setTerminalShare({ sessionId: selectedSessionId, state }), [selectedSessionId]);
  const onWorkspaceShareStateChange = useCallback((state: MobileSharePanelState) => setWorkspaceShareState(state), []);
  const terminalShareState = terminalShare && terminalShare.sessionId === selectedSession?.id ? terminalShare.state : null;

  const previewStatus = !nativeEnabled
    ? 'Browser preview'
    : terminalShareState?.active || workspaceShareState?.active
      ? 'Link ready to scan'
      : selectedSession
        ? `${selectedSession.sessionName} selected`
        : 'Choose a connected terminal';

  return (
    <section className="sd-mobile-share-screen" aria-label="Mobile share workspace">
      <header className="sd-mobile-share-screen-header bt-page-heading">
        <div>
          <h1>Mobile share</h1>
          <span>Pair a phone with one terminal or your whole workspace.</span>
        </div>
        {sessions.length > 0 && <div className="sd-mobile-share-screen-status">
          <span><i className={activeSessionCount ? 'is-active' : ''} /> {activeSessionCount} active</span>
        </div>}
      </header>

      {!sessions.length && <WorkspaceStart
        icon={Smartphone}
        title={nativeEnabled ? 'Open a terminal to share' : 'Share from the desktop app'}
        description="Connect a device, create a link, then scan the QR code with a phone on the same network.">
        {nativeEnabled && onRequestConnection && <button className="sd-primary-button" type="button" onClick={onRequestConnection}>
          <Radio size={17} aria-hidden="true" /> New terminal
        </button>}
      </WorkspaceStart>}

      <div className="sd-mobile-share-screen-note">
        <ShieldCheck size={17} aria-hidden="true" />
        <div><strong>Read-only by default</strong><span>Only share links with people you trust on your local network.</span></div>
      </div>

      {sessions.length > 0 && <section className="sd-mobile-share-session-picker" aria-labelledby="mobile-share-session-heading">
        <div className="sd-mobile-share-section-heading">
          <div><h2 id="mobile-share-session-heading">Choose a terminal</h2></div>
          <span>{sessions.length} open</span>
        </div>
        <div className="sd-mobile-share-session-list">
          {sessions.map((session) => {
            const isSelected = session.id === selectedSessionId;
            return <button
              className={`sd-mobile-share-session ${isSelected ? 'is-selected' : ''}`}
              type="button"
              key={session.id}
              aria-pressed={isSelected}
              onClick={() => onSelectSession(session.id)}
            >
              <i className={`sd-mobile-share-session-dot ${session.connectionState}`} />
              <span><strong>{session.sessionName}</strong><small>{session.port} · {connectionLabel(session.connectionState)}</small></span>
              {isSelected ? <Check size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
            </button>;
          })}
        </div>
      </section>}

      {/* Keep polling for existing workspace links even when the last terminal closes. */}
      <div className="sd-mobile-share-screen-grid" hidden={!sessions.length && !workspaceShareState?.active && !workspaceShareState?.notice}>
        <WorkspaceMobileSharePanel nativeEnabled={nativeEnabled} activeSessionCount={activeSessionCount} onStateChange={onWorkspaceShareStateChange} />

        {sessions.length > 0 && <section className="sd-mobile-share-terminal-card" aria-labelledby="mobile-share-terminal-heading">
          <div className="sd-mobile-share-terminal-heading">
            <div className="sd-mobile-share-selected-session">
              <div className="sd-mobile-share-terminal-icon"><TerminalSquare size={18} aria-hidden="true" /></div>
              <div>
                <h2 id="mobile-share-terminal-heading">{selectedSession?.sessionName ?? 'Terminal link'}</h2>
                <span>{selectedSession ? selectedSession.port : 'Share one serial feed with a phone.'}</span>
              </div>
            </div>
            {selectedSession && <span className={`sd-mobile-share-terminal-status ${selectedSession.connectionState}`}><i />{connectionLabel(selectedSession.connectionState)}</span>}
          </div>

          {selectedSession ? <MobileSharePanel
            key={selectedSession.id}
            embedded
            sessionId={selectedSession.id}
            nativeSession={selectedSession.native}
            sessionConnected={selectedSession.connectionState === 'connected'}
            onStateChange={onTerminalShareStateChange}
          /> : <div className="sd-mobile-share-terminal-empty">
            <Smartphone size={19} aria-hidden="true" />
            <strong>No terminal selected</strong>
            <span>Select one above to manage its pairing link.</span>
          </div>}
        </section>}
      </div>

      <details className="sd-mobile-share-preview-disclosure">
        <summary>
          <span className="sd-mobile-share-preview-disclosure-icon"><Smartphone size={16} aria-hidden="true" /></span>
          <span className="sd-mobile-share-preview-disclosure-copy"><strong>Phone preview</strong><small>{previewStatus}</small></span>
          <ChevronDown className="sd-mobile-share-preview-disclosure-chevron" size={17} aria-hidden="true" />
        </summary>
        <div className="sd-mobile-share-preview-body">
          <MobileCompanionPreview
            nativeEnabled={nativeEnabled}
            selectedSession={selectedSession}
            terminalShare={terminalShareState}
            workspaceShare={workspaceShareState}
          />
        </div>
      </details>
    </section>
  );
}
