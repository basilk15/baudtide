import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { AlertCircle, CheckCircle2, LoaderCircle, Radio, RefreshCw, ShieldAlert, Usb, X } from 'lucide-react';
import { ThemedSelect } from '../ui/ThemedSelect';
import { defaultSerialConnectionSettings, type SerialConnectionSettings } from '../../lib/serial/serial';
import { clearRecentConnections, loadRecentConnections, removeRecentConnection, saveRecentConnection, type RecentConnection } from '../../lib/serial/recentConnections';
import './connection-dialog.css';
import { PortScanGuard } from '../../lib/serial/portScan';

export type SerialPortOption = {
  path: string;
  label?: string;
  manufacturer?: string;
};

export type PortScanState = 'idle' | 'loading' | 'ready' | 'empty' | 'permission-denied' | 'error';

export type ConnectionRequest = {
  port: string;
  baudRate: number;
  sessionName: string;
  manualPort: boolean;
  settings: SerialConnectionSettings;
};

/** Complete, reviewable serial settings that can prefill connection setup. */
export type ConnectionDialogDefaults = Pick<ConnectionRequest, 'port' | 'baudRate' | 'sessionName' | 'settings'> & {
  /** Shown only when a deliberate setup handoff needs extra safety context. */
  setupNotice?: string;
};

export type ConnectionDialogProps = {
  isOpen: boolean;
  onClose: () => void;
  onStartMonitoring: (request: ConnectionRequest) => void | Promise<void>;
  /** Replace this callback with native port discovery when the backend arrives. */
  onScan?: () => Promise<SerialPortOption[]>;
  initialPorts?: SerialPortOption[];
  initialPort?: string;
  initialBaudRate?: number;
  initialSessionName?: string;
  initialSettings?: SerialConnectionSettings;
  /** Explains why setup is prefilled without implying a port was opened. */
  initialSetupNotice?: string;
  /** Makes every UI scan state easy to exercise without a backend. */
  initialScanState?: PortScanState;
  nativeEnabled?: boolean;
  /** Ports with an open terminal; duplicate connections would otherwise orphan a tab. */
  activePorts?: string[];
};

const baudRates = [300, 600, 1200, 2400, 4800, 9600, 14400, 19200, 28800, 31250, 38400, 57600, 74880, 115200, 230400, 250000, 460800, 500000, 921600, 1_000_000, 2_000_000];
const emptyPorts: SerialPortOption[] = [];
const noActivePorts: string[] = [];

function nameForPort(port: string, ports: SerialPortOption[]) {
  return ports.find((item) => item.path === port)?.label ?? '';
}

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try { return JSON.stringify(error); } catch { return 'Unknown error.'; }
}

export function ConnectionDialog({
  isOpen,
  onClose,
  onStartMonitoring,
  onScan,
  initialPorts = emptyPorts,
  initialPort,
  initialBaudRate = 115200,
  initialSessionName = '',
  initialSettings = defaultSerialConnectionSettings,
  initialSetupNotice,
  initialScanState = 'ready',
  nativeEnabled = false,
  activePorts = noActivePorts,
}: ConnectionDialogProps) {
  const scanGuard = useRef(new PortScanGuard());
  const titleId = useId();
  const descriptionId = useId();
  const formId = useId();
  const portErrorId = `${formId}-port-error`;
  const baudErrorId = `${formId}-baud-error`;
  const nameErrorId = `${formId}-name-error`;
  const dialogRef = useRef<HTMLElement>(null);
  const dialogScrollRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [ports, setPorts] = useState(initialPorts);
  const [scanState, setScanState] = useState<PortScanState>(initialScanState);
  const [port, setPort] = useState(initialPort ?? initialPorts[0]?.path ?? '');
  const portRef = useRef(port);
  const updatePort = (value: string) => { portRef.current = value; setPort(value); };
  const [manualPort, setManualPort] = useState(false);
  const [baudRate, setBaudRate] = useState(String(initialBaudRate));
  const [customBaud, setCustomBaud] = useState(!baudRates.includes(initialBaudRate));
  const [settings, setSettings] = useState<SerialConnectionSettings>(initialSettings);
  const [sessionName, setSessionName] = useState(initialSessionName || nameForPort(initialPort ?? initialPorts[0]?.path ?? '', initialPorts));
  const [recentConnections, setRecentConnections] = useState<RecentConnection[]>([]);
  const [recentStatus, setRecentStatus] = useState('');
  const [errors, setErrors] = useState<{ port?: string; baudRate?: string; sessionName?: string }>({});
  const [isSubmitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  useEffect(() => {
    scanGuard.current.reset();
    if (!isOpen) return;
    setPorts(initialPorts);
    setScanState(initialScanState);
    updatePort(initialPort ?? initialPorts[0]?.path ?? '');
    setManualPort(Boolean(initialPort && !initialPorts.some((item) => item.path === initialPort)));
    setBaudRate(String(initialBaudRate));
    setCustomBaud(!baudRates.includes(initialBaudRate));
    setSettings(initialSettings);
    setSessionName(initialSessionName || nameForPort(initialPort ?? initialPorts[0]?.path ?? '', initialPorts));
    setRecentConnections(loadRecentConnections());
    setRecentStatus('');
    setErrors({});
    setSubmitError('');
    setSubmitting(false);

    // Keep the opening context visible. Focusing a field lower in the form
    // makes the browser scroll the dialog past its title and recent presets.
    const resetOpeningPosition = () => {
      dialogScrollRef.current?.scrollTo({ top: 0 });
      closeButtonRef.current?.focus({ preventScroll: true });
    };
    resetOpeningPosition();
    const animationFrame = window.requestAnimationFrame(resetOpeningPosition);
    return () => { window.cancelAnimationFrame(animationFrame); scanGuard.current.reset(); };
  }, [isOpen, initialPorts, initialPort, initialBaudRate, initialSessionName, initialSettings, initialScanState]);

  useEffect(() => {
    if (isOpen && onScan) void scanPorts();
  }, [isOpen, onScan]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const trapFocus = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab') return;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  async function scanPorts() {
    const scan = scanGuard.current.begin();
    setScanState('loading');
    setSubmitError('');
    try {
      const found = onScan ? await onScan() : [];
      if (!scanGuard.current.isCurrent(scan)) return;
      setPorts(found);
      setScanState(found.length ? 'ready' : 'empty');
      if (found.length && scanGuard.current.canSelect(scan)) {
        const selectedPath = portRef.current || found[0].path;
        updatePort(selectedPath);
        setSessionName((current) => current || nameForPort(selectedPath, found));
      }
    } catch (error) {
      if (!scanGuard.current.isCurrent(scan)) return;
      const message = errorMessage(error);
      setScanState(/permission|access|denied/i.test(message) ? 'permission-denied' : 'error');
      setSubmitError(`Could not scan serial ports: ${message}`);
    }
  }

  const selectPort = (nextPort: string) => {
    scanGuard.current.choose();
    updatePort(nextPort);
    setManualPort(false);
    setErrors((current) => ({ ...current, port: undefined }));
    if (!sessionName.trim()) setSessionName(nameForPort(nextPort, ports));
  };

  const applyRecentConnection = (recent: RecentConnection) => {
    scanGuard.current.choose();
    updatePort(recent.port);
    setManualPort(!ports.some((item) => item.path === recent.port));
    setBaudRate(String(recent.baudRate));
    setCustomBaud(!baudRates.includes(recent.baudRate));
    setSettings(recent.settings);
    setSessionName(recent.sessionName);
    setErrors({});
    setSubmitError('');
  };

  const focusRecentControl = () => {
    window.requestAnimationFrame(() => {
      const nextControl = dialogRef.current?.querySelector<HTMLElement>('[data-recent-preset], [data-scan-again]');
      nextControl?.focus();
    });
  };

  const removeRecentPreset = (recent: RecentConnection) => {
    const updated = removeRecentConnection(recent);
    if (!updated) {
      setRecentStatus(`Could not remove ${recent.sessionName}. Your saved settings are unavailable right now.`);
      return;
    }
    setRecentConnections(updated);
    setRecentStatus(`Removed ${recent.sessionName} from recent settings.`);
    focusRecentControl();
  };

  const clearRecentPresets = () => {
    if (!clearRecentConnections()) {
      setRecentStatus('Could not clear recent settings. Your saved settings are unavailable right now.');
      return;
    }
    setRecentConnections([]);
    setRecentStatus('Cleared all recent connection settings.');
    focusRecentControl();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting || scanState === 'loading') return;
    const form = event.currentTarget;
    const nextErrors: typeof errors = {};
    if (!port.trim()) nextErrors.port = 'Enter a serial-port path.';
    else if (activePorts.includes(port.trim())) nextErrors.port = `${port.trim()} is already open in a BaudTide terminal.`;
    const numericBaud = Number(baudRate);
    if (!Number.isInteger(numericBaud) || numericBaud < 300 || numericBaud > 4000000) nextErrors.baudRate = 'Use a baud rate between 300 and 4,000,000.';
    if (!sessionName.trim()) nextErrors.sessionName = 'Give this session a name.';
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      window.requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }

    setSubmitting(true);
    setSubmitError('');
    try {
      const request = { port: port.trim(), baudRate: numericBaud, sessionName: sessionName.trim(), manualPort, settings };
      await onStartMonitoring(request);
      saveRecentConnection(request);
      setRecentConnections(loadRecentConnections());
    } catch (error) {
      setSubmitError(errorMessage(error));
      setSubmitting(false);
    }
  };

  const showManualPort = !nativeEnabled || manualPort;
  const scanNotice = {
    idle: null,
    loading: <div className="sd-scan-notice loading"><LoaderCircle className="sd-spin" size={16} /> Looking for connected serial ports…</div>,
    ready: ports.length ? <div className="sd-scan-notice success"><CheckCircle2 size={16} /> {ports.length} port{ports.length === 1 ? '' : 's'} found. Select one or enter a path manually.</div> : null,
    empty: <div className="sd-scan-notice warning"><Usb size={16} /> No serial ports found. Connect a device, or enter its path manually.</div>,
    'permission-denied': <div className="sd-scan-notice danger"><ShieldAlert size={16} /> Permission to inspect serial ports was denied. Check your Linux device permissions.</div>,
    error: <div className="sd-scan-notice danger"><AlertCircle size={16} /> Port discovery failed. You can retry or enter a path manually.</div>,
  }[scanState];

  return (
    <div className="sd-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        ref={dialogRef}
        className="sd-connection-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onKeyDown={trapFocus}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div ref={dialogScrollRef} className="sd-dialog-scroll">
          <div className="sd-dialog-heading-row">
            <div className="sd-dialog-icon"><Radio size={21} /></div>
            <button ref={closeButtonRef} className="sd-dialog-close" type="button" onClick={onClose} aria-label="Close connection dialog"><X size={18} /></button>
          </div>
          <h2 id={titleId}>{nativeEnabled ? 'Connect a device' : 'Preview terminal setup'}</h2>
          <p id={descriptionId} className="sd-dialog-subtitle">{nativeEnabled ? 'Choose a port and name the session. BaudTide will open it and start a raw local log immediately.' : 'Enter a port path and name the session to preview a terminal. Use the desktop app to connect hardware.'}</p>
          {initialSetupNotice && <p className="sd-dialog-setup-notice" role="status">{initialSetupNotice}</p>}

          <form id={formId} onSubmit={submit} noValidate>
          <p className="sd-recent-status" role="status" aria-live="polite" aria-atomic="true">{recentStatus}</p>
          {recentConnections.length > 0 && <section className="sd-recent-connections" aria-labelledby="recent-connections-heading">
            <div className="sd-recent-connections-heading">
              <div><strong id="recent-connections-heading">Recent settings</strong><span>Reuse a successful device setup.</span></div>
              <button className="sd-clear-recent-button" type="button" onClick={clearRecentPresets} aria-label="Clear all recent connection settings">Clear all</button>
            </div>
            <ul className="sd-recent-connection-list">
              {recentConnections.map((recent) => {
                const key = `${recent.sessionName}-${recent.port}-${recent.baudRate}-${recent.settings.dataBits}-${recent.settings.parity}-${recent.settings.stopBits}-${recent.settings.flowControl}`;
                const details = `${recent.port} · ${recent.baudRate.toLocaleString()} baud · ${recent.settings.dataBits}${recent.settings.parity === 'none' ? 'N' : recent.settings.parity === 'odd' ? 'O' : 'E'}${recent.settings.stopBits === 'one' ? '1' : '2'}`;
                return <li key={key} className="sd-recent-connection-item">
                  <button data-recent-preset type="button" onClick={() => applyRecentConnection(recent)} aria-label={`Use ${recent.sessionName} settings: ${details}`}>
                    <strong>{recent.sessionName}</strong><span>{details}</span>
                  </button>
                  <button className="sd-remove-recent-button" type="button" onClick={() => removeRecentPreset(recent)} aria-label={`Remove ${recent.sessionName} from recent settings`}>Remove</button>
                </li>;
              })}
            </ul>
          </section>}
          {nativeEnabled && <div className="sd-dialog-scan-row">
            <span>Available ports</span>
            <button data-scan-again className="sd-link-button" type="button" onClick={scanPorts} disabled={scanState === 'loading'}>
              {scanState === 'loading' ? <LoaderCircle className="sd-spin" size={14} /> : <RefreshCw size={14} />} Scan again
            </button>
          </div>}
          {nativeEnabled && scanNotice}

          <div className="sd-form-grid">
            {nativeEnabled && <div className="sd-form-field sd-full-width"><span>Port</span>
              <ThemedSelect label="Serial port" value={manualPort ? '__manual__' : port} placeholder="Enter a port path manually…" invalid={Boolean(errors.port) && !manualPort} describedBy={errors.port && !manualPort ? portErrorId : undefined} onChange={(value) => value === '__manual__' ? (scanGuard.current.choose(), setManualPort(true)) : selectPort(value)} options={[...(port && !manualPort && !ports.some((item) => item.path === port) ? [{ value: port, label: `${port} · not currently detected` }] : []), ...ports.map((item) => ({ value: item.path, label: `${item.path}${item.label ? ` · ${item.label}` : ''}` })), { value: '__manual__', label: 'Enter a port path manually…' }]} />
              {!manualPort && errors.port && <small id={portErrorId} className="sd-field-error">{errors.port}</small>}
            </div>}
            {showManualPort && <div className="sd-form-field sd-full-width">
              <label htmlFor={`${formId}-port`}>{nativeEnabled ? 'Manual port path' : 'Port path'}</label>
              <input id={`${formId}-port`} className="sd-port-path-input" autoComplete="off" value={port} onChange={(event) => { scanGuard.current.choose(); updatePort(event.target.value); setErrors((current) => ({ ...current, port: undefined })); }} placeholder="e.g. /dev/ttyUSB0" aria-invalid={Boolean(errors.port)} aria-describedby={errors.port ? portErrorId : undefined} />
              {errors.port && <small id={portErrorId} className="sd-field-error">{errors.port}</small>}
            </div>}
            <div className="sd-form-field"><span>Baud rate</span>
              <ThemedSelect label="Baud rate" value={customBaud ? '__custom__' : baudRate} placeholder="Select a baud rate" invalid={Boolean(errors.baudRate) && !customBaud} describedBy={errors.baudRate && !customBaud ? baudErrorId : undefined} onChange={(value) => {
                if (value === '__custom__') { setCustomBaud(true); setBaudRate(''); } else { setCustomBaud(false); setBaudRate(value); }
                setErrors((current) => ({ ...current, baudRate: undefined }));
              }} options={[...baudRates.map((rate) => ({ value: String(rate), label: `${rate.toLocaleString()} baud` })), { value: '__custom__', label: 'Custom baud rate…' }]} />
              {customBaud && <input aria-label="Custom baud rate" inputMode="numeric" value={baudRate} onChange={(event) => { setBaudRate(event.target.value); setErrors((current) => ({ ...current, baudRate: undefined })); }} placeholder="Enter a baud rate" aria-invalid={Boolean(errors.baudRate)} aria-describedby={errors.baudRate ? baudErrorId : undefined} />}
              {errors.baudRate && <small id={baudErrorId} className="sd-field-error">{errors.baudRate}</small>}
            </div>
            <div className="sd-form-field">
              <label htmlFor={`${formId}-name`}>Session name</label>
              <input id={`${formId}-name`} autoComplete="off" value={sessionName} onChange={(event) => { setSessionName(event.target.value); setErrors((current) => ({ ...current, sessionName: undefined })); }} placeholder="e.g. Main controller" aria-invalid={Boolean(errors.sessionName)} aria-describedby={errors.sessionName ? nameErrorId : undefined} />
              {errors.sessionName && <small id={nameErrorId} className="sd-field-error">{errors.sessionName}</small>}
            </div>
            <fieldset className="sd-serial-settings sd-full-width">
              <legend>Serial framing</legend>
              <p>Use your device's documented framing and flow-control settings. Defaults are 8N1 with no flow control.</p>
              <div className="sd-serial-settings-grid">
                <label>Data bits
                  <ThemedSelect label="Data bits" value={String(settings.dataBits)} placeholder="Select data bits" onChange={(value) => setSettings((current) => ({ ...current, dataBits: Number(value) as SerialConnectionSettings['dataBits'] }))} options={[5, 6, 7, 8].map((value) => ({ value: String(value), label: String(value) }))} />
                </label>
                <label>Parity
                  <ThemedSelect label="Parity" value={settings.parity} placeholder="Select parity" onChange={(value) => setSettings((current) => ({ ...current, parity: value as SerialConnectionSettings['parity'] }))} options={[{ value: 'none', label: 'None' }, { value: 'odd', label: 'Odd' }, { value: 'even', label: 'Even' }]} />
                </label>
                <label>Stop bits
                  <ThemedSelect label="Stop bits" value={settings.stopBits} placeholder="Select stop bits" onChange={(value) => setSettings((current) => ({ ...current, stopBits: value as SerialConnectionSettings['stopBits'] }))} options={[{ value: 'one', label: '1' }, { value: 'two', label: '2' }]} />
                </label>
                <label>Flow control
                  <ThemedSelect label="Flow control" value={settings.flowControl} placeholder="Select flow control" onChange={(value) => setSettings((current) => ({ ...current, flowControl: value as SerialConnectionSettings['flowControl'] }))} options={[{ value: 'none', label: 'None' }, { value: 'software', label: 'Software (XON/XOFF)' }, { value: 'hardware', label: 'Hardware (RTS/CTS)' }]} />
                </label>
              </div>
            </fieldset>
          </div>
          </form>
        </div>
        <footer className="sd-dialog-footer">
          {submitError && <div className="sd-submit-error" role="alert"><AlertCircle size={15} /><span>{submitError}</span></div>}
          <div className="sd-dialog-actions">
            <button className="sd-secondary-button" type="button" onClick={onClose}>Cancel</button>
            <button className="sd-primary-button" type="submit" form={formId} disabled={isSubmitting || scanState === 'loading'}>
              {isSubmitting ? <LoaderCircle className="sd-spin" size={16} /> : <Radio size={16} />} {isSubmitting ? 'Starting…' : nativeEnabled ? 'Start monitoring' : 'Open preview terminal'}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
