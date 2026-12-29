import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, FolderOpen, HardDrive, LoaderCircle, Leaf, Moon, RefreshCw, RotateCcw, Sun, TerminalSquare, Palette } from 'lucide-react';
import { defaultPreferences, logDirectoryValidationError, type BaudTidePreferences, type DisplayEncoding, type LineEnding } from '../../lib/preferences/preferences';
import { getNativeCaptureStorageUsage } from '../../lib/serial/serial';
import { ThemedSelect } from '../ui/ThemedSelect';
import '../app/command-controls.css';

const storageLimits = [2, 5, 10, 25].map((gigabytes) => ({ value: gigabytes * 1024 ** 3, label: `${gigabytes} GB` }));

function formatBytes(bytes: number) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

type PreferencesScreenProps = {
  preferences: BaudTidePreferences;
  theme: BaudTidePreferences['appearance']['theme'];
  nativeEnabled: boolean;
  onSave: (settings: BaudTidePreferences) => Promise<BaudTidePreferences>;
  onThemePreview: (theme: BaudTidePreferences['appearance']['theme']) => void;
  onChooseLogDirectory: () => Promise<string | null>;
};

export function PreferencesScreen({ preferences, theme, nativeEnabled, onSave, onThemePreview, onChooseLogDirectory }: PreferencesScreenProps) {
  const [draft, setDraft] = useState(preferences);
  const previousPreferences = useRef(preferences);
  const [notice, setNotice] = useState('');
  const [saveError, setSaveError] = useState('');
  const [isSaving, setSaving] = useState(false);
  const [isChoosingDirectory, setChoosingDirectory] = useState(false);
  const [storedBytes, setStoredBytes] = useState<number | null>(null);
  const [storageError, setStorageError] = useState('');
  const [isRefreshingStorage, setRefreshingStorage] = useState(false);

  useEffect(() => {
    const previous = previousPreferences.current;
    previousPreferences.current = preferences;
    // A header theme change persists independently of this screen's serial and storage draft.
    const otherSettingsChanged = JSON.stringify([previous.serial, previous.storage]) !==
      JSON.stringify([preferences.serial, preferences.storage]);
    if (otherSettingsChanged) setDraft(preferences);
  }, [preferences]);

  const refreshStorageUsage = async () => {
    if (!nativeEnabled) return;
    setRefreshingStorage(true);
    try {
      setStoredBytes(await getNativeCaptureStorageUsage());
      setStorageError('');
    } catch {
      setStorageError('Could not read local capture usage.');
    } finally {
      setRefreshingStorage(false);
    }
  };

  useEffect(() => {
    if (!nativeEnabled) {
      setStoredBytes(null);
      setStorageError('');
      return;
    }
    void refreshStorageUsage();
    const timer = window.setInterval(() => void refreshStorageUsage(), 5_000);
    return () => window.clearInterval(timer);
    // The polling keeps an active raw capture's displayed size useful without changing it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nativeEnabled]);

  const update = (change: Partial<BaudTidePreferences['serial']> | Partial<BaudTidePreferences['storage']>, section: 'serial' | 'storage') => {
    setDraft((current) => ({ ...current, [section]: { ...current[section], ...change } }));
    setNotice('');
    setSaveError('');
  };
  const changeTheme = (theme: BaudTidePreferences['appearance']['theme']) => {
    onThemePreview(theme);
    setNotice('');
    setSaveError('');
  };
  const persist = async (next: BaudTidePreferences, message: string) => {
    const validationError = logDirectoryValidationError(next.storage.logDirectory.trim());
    if (validationError) {
      setSaveError(validationError);
      return;
    }
    setSaving(true);
    try {
      setDraft(await onSave(next));
      setNotice(message);
      setSaveError('');
    } catch (error) {
      setSaveError(
        error instanceof Error
          ? error.message
          : typeof error === 'string'
            ? error
            : 'Could not save preferences. Your log folder has not changed.',
      );
    } finally {
      setSaving(false);
    }
  };
  const logDirectoryError = logDirectoryValidationError(draft.storage.logDirectory.trim());
  const chooseDirectory = async () => {
    setChoosingDirectory(true);
    try {
      const directory = await onChooseLogDirectory();
      if (directory !== null) update({ logDirectory: directory }, 'storage');
    } finally {
      setChoosingDirectory(false);
    }
  };

  const storageUsagePercent = storedBytes === null ? null : Math.min((storedBytes / draft.storage.storageLimitBytes) * 100, 100);
  const storageLimitReached = storedBytes !== null && storedBytes >= draft.storage.storageLimitBytes;
  const storageLimitNear = !storageLimitReached && storedBytes !== null && storedBytes >= draft.storage.storageLimitBytes * 0.8;

  return (
    <section className="sd-preferences" aria-labelledby="preferences-heading">
      <header className="bt-page-heading">
        <div>
          <h1 id="preferences-heading">Preferences</h1>
          <span>{nativeEnabled ? 'Settings are saved locally on this computer.' : 'Settings are saved in this browser when storage is available.'}</span>
        </div>
      </header>
      <div className="sd-settings-grid">
        <fieldset className="sd-settings-card" disabled={isSaving}><legend><TerminalSquare size={18} aria-hidden="true" /> Serial defaults</legend>
          <label>Default baud rate<ThemedSelect label="Default baud rate" value={String(draft.serial.baudRate)} onChange={(value) => update({ baudRate: Number(value) }, 'serial')} placeholder="Select a baud rate" options={['9600', '57600', '115200', '230400'].map((value) => ({ value, label: `${Number(value).toLocaleString()} baud` }))} /></label>
          <label>Line ending<ThemedSelect label="Line ending" value={draft.serial.lineEnding} onChange={(value) => update({ lineEnding: value as LineEnding }, 'serial')} placeholder="Select line ending" options={[{ value: 'lf', label: 'LF (\\n)' }, { value: 'crlf', label: 'CRLF (\\r\\n)' }, { value: 'cr', label: 'CR (\\r)' }, { value: 'none', label: 'None' }]} /></label>
          <label>Display encoding<ThemedSelect label="Display encoding" value={draft.serial.displayEncoding} onChange={(value) => update({ displayEncoding: value as DisplayEncoding }, 'serial')} placeholder="Select encoding" options={[{ value: 'utf8', label: 'UTF-8' }, { value: 'ascii', label: 'ASCII' }, { value: 'hex', label: 'Hexadecimal' }]} /></label>
          <Toggle label="Show timestamps by default" checked={draft.serial.showTimestamps} onChange={(value) => update({ showTimestamps: value }, 'serial')} />
        </fieldset>
        <fieldset className="sd-settings-card" disabled={isSaving}><legend><Palette size={18} aria-hidden="true" /> Appearance &amp; reconnect</legend>
          <div className="bt-theme-options" role="group" aria-label="Application theme">
            {([
              { id: 'dark', label: 'Dark', Icon: Moon },
              { id: 'light', label: 'Light', Icon: Sun },
              { id: 'sage', label: 'Sage', Icon: Leaf },
            ] as const).map(({ id, label, Icon }) => (
              <button key={id} type="button" aria-pressed={theme === id} onClick={() => changeTheme(id)}>
                <span className={`bt-theme-sample theme-${id}`} aria-hidden="true"><i /><i /><i /></span>
                <Icon size={16} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>
          <p className="sd-field-hint">Preview a theme, then save to keep it.</p>
          <Toggle label="Reconnect when a device returns" checked={draft.serial.reconnectWhenDeviceReturns} onChange={(value) => update({ reconnectWhenDeviceReturns: value }, 'serial')} />
          <p className="sd-field-hint">Only failed connections retry. Devices without a unique USB ID need a manual check.</p>
        </fieldset>
        <fieldset className="sd-settings-card sd-storage-settings" disabled={isSaving}><legend><HardDrive size={18} aria-hidden="true" /> Local storage</legend>
          <label>Log folder<div className="sd-path-control"><input value={draft.storage.logDirectory} onChange={(event) => update({ logDirectory: event.target.value }, 'storage')} placeholder="Use BaudTide's default log location" aria-invalid={Boolean(logDirectoryError)} aria-describedby={logDirectoryError ? 'log-folder-error' : undefined} readOnly={nativeEnabled} /><button type="button" aria-label="Choose log folder" title={nativeEnabled ? 'Choose log folder' : 'Folder picker is available in the desktop app'} onClick={() => void chooseDirectory()} disabled={!nativeEnabled || isChoosingDirectory}>{isChoosingDirectory ? <LoaderCircle className="sd-spin" size={17} /> : <FolderOpen size={17} />}</button></div>{logDirectoryError && <small className="sd-preferences-field-error" id="log-folder-error">{logDirectoryError}</small>}</label>
          <label>Storage limit<ThemedSelect label="Storage limit" value={String(draft.storage.storageLimitBytes)} onChange={(value) => update({ storageLimitBytes: Number(value) }, 'storage')} placeholder="Select a storage limit" options={storageLimits.map((limit) => ({ value: String(limit.value), label: limit.label }))} /></label>
          {nativeEnabled ? <div className={`sd-storage-usage${storageLimitReached ? ' is-critical' : storageLimitNear ? ' is-warning' : ''}`} aria-live="polite">
            <div className="sd-storage-usage-heading"><span><HardDrive size={15} /> Stored captures</span><button type="button" onClick={() => void refreshStorageUsage()} disabled={isRefreshingStorage}>{isRefreshingStorage ? <LoaderCircle className="sd-spin" size={14} /> : <RefreshCw size={14} />} Refresh</button></div>
            {storageError ? <p className="sd-storage-usage-error"><AlertTriangle size={14} /> {storageError}</p> : storedBytes === null ? <p>Checking local capture usage…</p> : <><strong>{formatBytes(storedBytes)} <span>of {formatBytes(draft.storage.storageLimitBytes)} hard limit</span></strong><progress className="sd-storage-meter" value={storageUsagePercent ?? 0} max={100} aria-label={`${formatBytes(storedBytes)} of ${formatBytes(draft.storage.storageLimitBytes)} storage limit`} /><p>{storageLimitReached ? 'The hard limit has been reached. New and active captures stop before exceeding it.' : storageLimitNear ? 'Approaching the hard limit. Review saved logs or choose a larger limit before a long capture.' : 'Usage includes raw captures, receive timing, and bytes buffered by active sessions.'}</p></>}
          </div> : <p className="sd-field-hint">Capture usage is available in the BaudTide desktop app.</p>}
          <p className="sd-field-hint">New captures use this folder. Lowering the limit can stop active captures. Existing logs are kept.</p>
        </fieldset>
      </div>
      <footer className="bt-preferences-footer">
        {saveError && <p className="sd-preferences-save-error" role="alert">{saveError}</p>}
        {notice && <span role="status">{notice}</span>}
        <div className="sd-settings-actions"><button className="sd-secondary-button" type="button" disabled={isSaving} onClick={() => { const reset = defaultPreferences(); onThemePreview(reset.appearance.theme); void persist(reset, 'Defaults restored and saved.'); }}><RotateCcw size={16} /> Reset settings</button><button className="sd-primary-button" type="button" disabled={isSaving || Boolean(logDirectoryError)} onClick={() => void persist({ ...draft, appearance: { theme } }, nativeEnabled ? 'Preferences saved locally.' : 'Preferences saved in this browser preview.')}>{isSaving ? <><LoaderCircle className="sd-spin" size={16} /> Saving…</> : <><Check size={16} /> Save preferences</>}</button></div>
      </footer>
    </section>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="sd-toggle-row"><span>{label}</span><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /><i aria-hidden="true" /></label>;
}
