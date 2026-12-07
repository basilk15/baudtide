import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Archive, Check, Clock3, Copy, FileText, FolderOpen, HardDrive, LoaderCircle, Radio, RefreshCw, Save, Search, TextSearch, Trash2, Upload, X } from 'lucide-react';
import { cancelNativeSavedLogSearch, deleteNativeSavedLog, listNativeSavedLogs, readNativeSavedLog, saveNativeSavedLog, searchNativeSavedLogs, type SavedLog, type SavedLogContent, type SavedLogSearchResponse } from '../../lib/serial/serial';
import type { ConnectionDialogDefaults } from '../connection/ConnectionDialog';
import { ThemedSelect, type ThemedSelectOption } from '../ui/ThemedSelect';
import './saved-logs.css';
import { inspectCaptureBundle, exportCaptureBundle, importCaptureBundle, pendingCaptureBundleImports, finishCaptureBundleImport, type PendingCaptureBundle } from '../../lib/serial/serial';
import { loadCaptureMarkers, type PortableCaptureNote } from '../../lib/captures/captureEvents';
import { restoreCaptureBundleMetadata } from '../../lib/captures/captureBundleRecovery';
import { loadTelemetryDecoderProfiles, type TelemetryDecoderProfile } from '../../lib/telemetry/telemetryDecoders';
import { CaptureBundleReview } from './CaptureBundleReview';
import { ExampleCaptureGallery } from './ExampleCaptureGallery';
import { CaptureViewsControls } from './CaptureViewsControls';
import type { CaptureViewFilters } from '../../lib/captures/captureViews';
import { CaptureOrganizationControls } from './CaptureOrganizationControls';
import { CaptureOrganizationReadError, loadCaptureOrganization, removeCaptureOrganization, setCaptureFavorite, setCaptureTags, type CaptureOrganizationLibrary } from '../../lib/captures/captureOrganization';

import { CaptureInventoryExport } from './CaptureInventoryExport';
import { CaptureNotebook } from './CaptureNotebook';
import { loadCaptureNotebooks, saveCaptureNotebook, removeCaptureNotebook, type CaptureNotebooks } from '../../lib/captures/captureNotebook';
import { SavedLogMatchInspector, type SavedLogMatchSelection } from './SavedLogMatchInspector';

type SavedLogsScreenProps = {
  initiallyShowExamples?: boolean;
  nativeEnabled: boolean;
  activeLogPath?: string;
  onRequestConnection: () => void;
  /** Opens setup only; a serial session starts only after dialog confirmation. */
  onReconnectWithSettings: (defaults: ConnectionDialogDefaults) => void;
  onOpenInVisualize: (log: SavedLog) => void;
};

type LogStateFilter = CaptureViewFilters['state'];
type LogSort = CaptureViewFilters['sort'];

const logStateFilterLabels: Record<LogStateFilter, string> = {
  all: 'All',
  active: 'Active',
  completed: 'Completed',
  attention: 'Needs attention',
};

const logSortOptions: ThemedSelectOption[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'largest', label: 'Largest first' },
  { value: 'name', label: 'Name A–Z' },
];

function timestampForSort(log: SavedLog) {
  const timestamp = Date.parse(log.startedAt ?? log.modifiedAt);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function compareText(left: string, right: string) {
  const normalizedLeft = left.toLowerCase();
  const normalizedRight = right.toLowerCase();
  if (normalizedLeft !== normalizedRight) return normalizedLeft < normalizedRight ? -1 : 1;
  if (left !== right) return left < right ? -1 : 1;
  return 0;
}

function compareLogsDeterministically(left: SavedLog, right: SavedLog) {
  return compareText(left.sessionName, right.sessionName)
    || compareText(left.fileName, right.fileName)
    || compareText(left.path, right.path);
}

function formatBytes(bytes: number) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function formatCount(count: number, singular: string, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function formatCapturedAt(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown time';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function reconnectDefaultsForLog(log: SavedLog): ConnectionDialogDefaults | null {
  const { port, baudRate, sessionName, settings } = log;
  if (!log.metadataAvailable || !port?.trim() || !sessionName.trim()) return null;
  if (typeof baudRate !== 'number' || !Number.isInteger(baudRate) || baudRate < 300 || baudRate > 4_000_000) return null;
  if (!settings || ![5, 6, 7, 8].includes(settings.dataBits)) return null;
  if (!['none', 'odd', 'even'].includes(settings.parity)) return null;
  if (!['one', 'two'].includes(settings.stopBits)) return null;
  if (!['none', 'software', 'hardware'].includes(settings.flowControl)) return null;
  return {
    port: port.trim(),
    baudRate,
    sessionName: sessionName.trim(),
    settings,
    setupNotice: 'Saved capture settings are prefilled. Review them, then select Start monitoring to open a device.',
  };
}

async function copyText(value: string) {
  if (!navigator.clipboard) throw new Error('Clipboard access is unavailable.');
  await navigator.clipboard.writeText(value);
}

export function SavedLogsScreen({ initiallyShowExamples = false, nativeEnabled, activeLogPath, onRequestConnection, onReconnectWithSettings, onOpenInVisualize }: SavedLogsScreenProps) {
  const [notebooks, setNotebooks] = useState<CaptureNotebooks>(() => Object.create(null));
  const [notebookError, setNotebookError] = useState('');
  const [notebookUnavailable, setNotebookUnavailable] = useState(true);
  const [notebookQuery, setNotebookQuery] = useState('');
  const reloadNotebooks = () => {
    try { setNotebooks(loadCaptureNotebooks()); setNotebookError(''); setNotebookUnavailable(false); }
    catch (reason) { setNotebookError(String(reason instanceof Error ? reason.message : reason)); setNotebookUnavailable(true); }
  };
  useEffect(() => { if (nativeEnabled) reloadNotebooks(); }, [nativeEnabled]);
  const [listing, setListing] = useState<{ requestId: number; logs: SavedLog[] }>({ requestId: 0, logs: [] });
  const { logs } = listing;
  const [query, setQuery] = useState('');
  const [fullSearch, setFullSearch] = useState(false);
  const [stateFilter, setStateFilter] = useState<LogStateFilter>('all');
  const [sort, setSort] = useState<LogSort>('newest');
  const [searchResponse, setSearchResponse] = useState<{ query: string; requestId: number; response: SavedLogSearchResponse } | null>(null);
  const [searchError, setSearchError] = useState('');
  const [isSearching, setSearching] = useState(false);
  const [isLoading, setLoading] = useState(nativeEnabled);
  const [isRefreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<(SavedLog & SavedLogContent) | null>(null);
  const [matchSelection, setMatchSelection] = useState<SavedLogMatchSelection | null>(null);
  const matchTrigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [openingPaths, setOpeningPaths] = useState<Set<string>>(() => new Set());
  const [savingPaths, setSavingPaths] = useState<Set<string>>(() => new Set());
  const [pendingDeletion, setPendingDeletion] = useState<SavedLog | null>(null);
  const [isDeleting, setDeleting] = useState<string | null>(null);
  const [deletionError, setDeletionError] = useState('');
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [organization, setOrganization] = useState<CaptureOrganizationLibrary>(() => Object.create(null));
  const [organizationError, setOrganizationError] = useState('');
  const [organizationUnavailable, setOrganizationUnavailable] = useState(true);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [tagFilter, setTagFilter] = useState('');
  const [editingOrganizationPath, setEditingOrganizationPath] = useState('');
  const organizationFilter = useRef<HTMLSelectElement>(null);
  const organizationFocusPath = useRef('');
  const reportOrganizationError = (reason: unknown) => {
    setOrganizationError(reason instanceof Error ? reason.message : 'Capture organization is unavailable.');
    if (reason instanceof CaptureOrganizationReadError) setOrganizationUnavailable(true);
  };
  const reloadOrganization = () => {
    try { setOrganization(loadCaptureOrganization()); setOrganizationUnavailable(false); setOrganizationError(''); }
    catch (reason) { setOrganizationUnavailable(true); reportOrganizationError(reason); }
  };
  useEffect(() => { if (nativeEnabled) reloadOrganization(); }, [nativeEnabled]);
  const [bundleBusy, setBundleBusy] = useState(false);
  const [examplesVisible, setExamplesVisible] = useState(initiallyShowExamples);
  const [importedCapturePath, setImportedCapturePath] = useState('');
  const examplesTrigger = useRef<HTMLButtonElement | null>(null);
  const examplesHeaderButton = useRef<HTMLButtonElement>(null);
  const [pendingBundles, setPendingBundles] = useState<PendingCaptureBundle[]>([]);
  const [bundleReview, setBundleReview] = useState<{ log: SavedLog; notes: PortableCaptureNote[]; profiles: TelemetryDecoderProfile[]; timing: 'recorded' | 'approximate' } | null>(null);
  const [bundleError, setBundleError] = useState('');
  const completedBundleIds = useRef(new Set<string>());
  const libraryRequestSequence = useRef(0);
  const lastCompletedListing = useRef(0);
  const fullSearchSequence = useRef(0);
  const activeFullSearch = useRef<{ id: string; cancel: () => void } | null>(null);
  const deletedLogPaths = useRef(new Set<string>());
  const deleteInFlight = useRef<string | null>(null);
  const openingInFlight = useRef(new Set<string>());
  const savingInFlight = useRef(new Set<string>());
  const previewSequence = useRef(0);
  const deleteDialog = useRef<HTMLElement | null>(null);
  const deleteCancelButton = useRef<HTMLButtonElement | null>(null);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const refreshButton = useRef<HTMLButtonElement | null>(null);

  const describeSearchResponse = (response: SavedLogSearchResponse) => {
    const messages: string[] = [];
    if (response.fullSearch) {
      messages.push(`Complete-capture search scanned ${formatBytes(response.scannedBytes)} across ${formatCount(response.scannedLogCount, 'log')}.`);
      if (response.indexedLogCount) messages.push(`Used the local text index for ${formatCount(response.indexedLogCount, 'log')}.`);
      if (response.indexRebuiltLogCount) messages.push(`Built or refreshed ${formatCount(response.indexRebuiltLogCount, 'index')}.`);
      if (response.indexFallbackLogCount) messages.push(`Fell back to raw scanning for ${formatCount(response.indexFallbackLogCount, 'log')}.`);
      if (response.indexUpdateLimited) messages.push('Some very large captures will remain on the cancellable raw-scan path until a later search.');
    } else {
      messages.push(`Quick search streams up to ${formatBytes(response.perLogByteLimit ?? 0)} per log and ${formatBytes(response.totalByteLimit ?? 0)} total. Turn on “Search complete captures” for an exact full-library scan.`);
    }
    if (response.truncated) messages.push('Some log bytes were not scanned within the quick-search limit.');
    if (response.resultLimitReached) messages.push(`The first ${response.resultLimit} matching logs are shown.`);
    return messages.join(' ');
  };

  const refresh = async ({ showSpinner = false, rerunSearch = false } = {}) => {
    if (!nativeEnabled) return;
    const requestId = ++libraryRequestSequence.current;
    if (showSpinner) setRefreshing(true);
    try {
      const nextLogs = await listNativeSavedLogs();
      if (requestId < lastCompletedListing.current) return;
      setListing({ requestId, logs: nextLogs.filter((log) => !deletedLogPaths.current.has(log.path)) });
      setError('');
    } catch (reason) {
      if (requestId < lastCompletedListing.current) return;
      setError(reason instanceof Error ? reason.message : 'Could not load saved logs.');
    } finally {
      lastCompletedListing.current = Math.max(lastCompletedListing.current, requestId);
      setLoading(false);
      if (rerunSearch) setLibraryRevision((current) => current + 1);
      if (showSpinner) setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!nativeEnabled) {
      setLoading(false);
      return undefined;
    }
    void refresh();
    const timer = activeLogPath ? window.setInterval(() => void refresh(), 2_000) : undefined;
    return () => { if (timer) window.clearInterval(timer); };
    // The active file path intentionally restarts the lightweight refresh only when capture changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLogPath, nativeEnabled]);

  useEffect(() => {
    if (!nativeEnabled) return;
    let cancelled = false;
    void pendingCaptureBundleImports().then((pending) => { if (!cancelled) setPendingBundles((current) => {
      const merged = new Map(current.map((item) => [item.id, item]));
      pending.filter((item) => !completedBundleIds.current.has(item.id)).forEach((item) => merged.set(item.id, item));
      return [...merged.values()];
    }); })
      .catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not check pending imports.'); });
    return () => { cancelled = true; };
  }, [nativeEnabled]);

  const restoreBundle = async (pending: PendingCaptureBundle, skipNotes = false) => {
    restoreCaptureBundleMetadata(pending, localStorage, skipNotes);
    await finishCaptureBundleImport(pending.id);
    completedBundleIds.current.add(pending.id);
    setImportedCapturePath(pending.capturePath);
    setPendingBundles((current) => current.filter((item) => item.id !== pending.id));
  };

  const importBundle = async (example: boolean | string = false) => {
    if (bundleBusy) return;
    setImportedCapturePath('');
    setBundleBusy(true); setError('');
    try {
      const pending = await importCaptureBundle(example);
      if (!pending) return;
      let restorationError = '';
      try {
        await restoreBundle(pending);
        setNotice(`Imported ${pending.metadata.name}.`);
        window.setTimeout(() => setNotice(''), 3600);
      } catch (reason) {
        setPendingBundles((current) => [...current.filter((item) => item.id !== pending.id), pending]);
        restorationError = reason instanceof Error ? reason.message : 'Capture imported, but its notes or decoder could not be restored.';
      }
      await refresh({ rerunSearch: true });
      if (restorationError) setError(restorationError);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not import the capture bundle.'); }
    finally { setBundleBusy(false); }
  };

  const retryBundle = async (pending: PendingCaptureBundle, skipNotes = false) => {
    if (bundleBusy) return;
    if (skipNotes && !window.confirm('Skip importing notes for this attempt? Any notes already restored and the original bundle remain unchanged.')) return;
    setImportedCapturePath('');
    setBundleBusy(true); setError('');
    try { await restoreBundle(pending, skipNotes); setNotice(`Restored ${pending.metadata.name}${skipNotes ? ' (note import skipped)' : ''}.`); window.setTimeout(() => setNotice(''), 3600); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not restore the imported capture details.'); }
    finally { setBundleBusy(false); }
  };

  const reviewBundle = async (log: SavedLog) => {
    if (bundleBusy || isActiveCapture(log)) return;
    setBundleBusy(true); setError('');
    try {
      const timing = await inspectCaptureBundle(log.path);
      const notes = loadCaptureMarkers().filter((marker) => marker.capturePath === log.path)
        .map(({ timestamp, sourceName, label, note }) => ({ timestamp, sourceName, label, note }));
      setBundleError(''); setBundleReview({ log, notes, profiles: loadTelemetryDecoderProfiles(), timing: timing.timingMode });
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not prepare the capture for export.'); }
    finally { setBundleBusy(false); }
  };

  const exportBundle = async (decoderId: string | null) => {
    if (!bundleReview || bundleBusy) return;
    setBundleBusy(true); setBundleError('');
    try {
      const { log, notes, profiles } = bundleReview;
      const state = log.state === 'capturing' ? 'unknown' : log.state;
      const result = await exportCaptureBundle(log.path, { name: log.sessionName, state, notes, decoder: profiles.find((item) => item.id === decoderId) ?? null,
        ...(log.startedAt ? { startedAt: log.startedAt } : {}), ...(log.endedAt ? { endedAt: log.endedAt } : {}), modifiedAt: log.modifiedAt });
      if (result) { setBundleReview(null); setNotice(`Exported ${log.sessionName}${result.timingMode === 'approximate' ? ' with approximate timing' : ''}.`); window.setTimeout(() => setNotice(''), 3600); }
    } catch (reason) { setBundleError(reason instanceof Error ? reason.message : 'Could not export the capture bundle.'); }
    finally { setBundleBusy(false); }
  };

  useEffect(() => {
    const normalized = query.trim();
    if (!nativeEnabled || !normalized) {
      setSearchResponse(null);
      setSearching(false);
      setSearchError('');
      return undefined;
    }
    let cancelled = false;
    let settled = false;
    let timer: number | undefined;
    const searchId = fullSearch ? `full-search-${Date.now()}-${++fullSearchSequence.current}` : undefined;
    const cancel = () => {
      if (cancelled || settled) return;
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      if (searchId) void cancelNativeSavedLogSearch(searchId).catch(() => undefined);
    };
    if (searchId) activeFullSearch.current = { id: searchId, cancel };
    // A response describes exactly one query. Drop the prior response before
    // debouncing so its results cannot be rendered under the new query, even
    // if the new native search subsequently fails.
    setSearchResponse(null);
    setSearchError('');
    setSearching(true);
    timer = window.setTimeout(() => {
      const requestId = ++libraryRequestSequence.current;
      void searchNativeSavedLogs(normalized, fullSearch, searchId)
        .then((response) => {
          if (!cancelled) {
            setSearchResponse({
              query: normalized,
              requestId,
              response: {
                ...response,
                results: response.results.filter((result) => !deletedLogPaths.current.has(result.log.path)),
              },
            });
            setSearchError('');
          }
        })
        .catch((reason) => {
          if (!cancelled) {
            setSearchResponse(null);
            setSearchError(reason instanceof Error ? reason.message : 'Could not search saved logs.');
          }
        })
        .finally(() => {
          settled = true;
          if (!cancelled) setSearching(false);
        });
    }, 220);
    return () => {
      cancel();
      if (activeFullSearch.current?.id === searchId) activeFullSearch.current = null;
    };
  }, [fullSearch, libraryRevision, nativeEnabled, query]);

  const cancelCompleteSearch = () => {
    const activeSearch = activeFullSearch.current;
    if (!activeSearch) return;
    activeSearch.cancel();
    activeFullSearch.current = null;
    setSearchResponse(null);
    setSearchError('');
    setSearching(false);
  };

  const activeSearch = searchResponse?.query === query.trim() ? searchResponse : null;
  const activeSearchResponse = activeSearch?.response ?? null;
  const isActiveCapture = (log: SavedLog) =>
    log.state === 'capturing' || Boolean(activeLogPath && activeLogPath === log.path);

  const matchesStateFilter = (log: SavedLog, filter: LogStateFilter) => {
    if (filter === 'all') return true;
    if (filter === 'active') return isActiveCapture(log);
    if (filter === 'attention') {
      return !isActiveCapture(log)
        && (log.state === 'error' || log.state === 'quota-reached' || log.state === 'interrupted');
    }
    return !isActiveCapture(log) && log.state !== 'error' && log.state !== 'quota-reached' && log.state !== 'interrupted';
  };

  const latestLogsByPath = useMemo(() => {
    const byPath = new Map(listing.logs.map((log) => [log.path, log]));
    if (activeSearch) {
      // Reconcile metadata by request order. A poll can finish while a long search is still running.
      const searchIsNewer = activeSearch.requestId > listing.requestId;
      for (const { log } of activeSearch.response.results) {
        if (searchIsNewer || !byPath.has(log.path)) byPath.set(log.path, log);
      }
    }
    return byPath;
  }, [activeSearch, listing]);
  const searchedLogs = useMemo(() => {
    if (!query.trim()) return logs.filter((log) => !deletedLogPaths.current.has(log.path));
    return activeSearchResponse?.results
      .map(({ log }) => latestLogsByPath.get(log.path) ?? log)
      .filter((log) => !deletedLogPaths.current.has(log.path)) ?? [];
  }, [activeSearchResponse, latestLogsByPath, logs, query]);
  const searchResultsByPath = useMemo(() => new Map(activeSearchResponse?.results.map((result) => [result.log.path, result]) ?? []), [activeSearchResponse]);
  const locallyFilteredLogs = useMemo(() => searchedLogs.filter(log => (!favoritesOnly || organization[log.path]?.favorite)
    && (!tagFilter || organization[log.path]?.tags.includes(tagFilter))
    && (!notebookQuery.trim() || [notebooks[log.path]?.title, notebooks[log.path]?.notes, ...(organization[log.path]?.tags ?? [])].join(' ').toLowerCase().includes(notebookQuery.trim().toLowerCase()))), [searchedLogs, organization, favoritesOnly, tagFilter, notebookQuery, notebooks]);
  const tagOptions = useMemo(() => [...new Set([...logs.flatMap(log => organization[log.path]?.tags ?? []), ...(tagFilter ? [tagFilter] : [])])].sort(), [logs, organization, tagFilter]);
  const stateFilterCounts = useMemo(() => ({
    all: locallyFilteredLogs.length,
    active: locallyFilteredLogs.filter((log) => matchesStateFilter(log, 'active')).length,
    completed: locallyFilteredLogs.filter((log) => matchesStateFilter(log, 'completed')).length,
    attention: locallyFilteredLogs.filter((log) => matchesStateFilter(log, 'attention')).length,
  }), [locallyFilteredLogs, activeLogPath]);
  const organizedLogs = useMemo(() => {
    const organize = locallyFilteredLogs.filter((log) => matchesStateFilter(log, stateFilter));
    return organize.sort((left, right) => {
      if (sort === 'name') return compareLogsDeterministically(left, right);
      if (sort === 'largest') return right.sizeBytes - left.sizeBytes || compareLogsDeterministically(left, right);
      const timeDifference = timestampForSort(left) - timestampForSort(right);
      return (sort === 'newest' ? -timeDifference : timeDifference) || compareLogsDeterministically(left, right);
    });
  }, [locallyFilteredLogs, stateFilter, sort, activeLogPath]);
  useEffect(() => {
    const path = organizationFocusPath.current || editingOrganizationPath;
    if (path && !organizedLogs.some(log => log.path === path)) {
      setEditingOrganizationPath('');
      organizationFilter.current?.focus();
    }
    organizationFocusPath.current = '';
  }, [organizedLogs, editingOrganizationPath]);
  const activeCount = [...latestLogsByPath.values()].filter(isActiveCapture).length;
  const hasActiveOrganization = stateFilter !== 'all' || sort !== 'newest' || favoritesOnly || !!tagFilter || !!notebookQuery;

  const resetOrganization = () => {
    setStateFilter('all');
    setSort('newest');
    setFavoritesOnly(false);
    setTagFilter('');
    setNotebookQuery('');
  };

  const openLog = async (log: SavedLog) => {
    if (deletedLogPaths.current.has(log.path) || openingInFlight.current.has(log.path)) return;
    openingInFlight.current.add(log.path);
    setOpeningPaths((current) => new Set(current).add(log.path));
    const requestSequence = ++previewSequence.current;
    try {
      const content = await readNativeSavedLog(log.path);
      if (requestSequence === previewSequence.current && !deletedLogPaths.current.has(log.path)) {
        setSelected({ ...log, ...content });
        setError('');
      }
    } catch (reason) {
      if (requestSequence === previewSequence.current && !deletedLogPaths.current.has(log.path)) {
        setError(reason instanceof Error ? reason.message : 'Could not open that saved log.');
      }
    } finally {
      openingInFlight.current.delete(log.path);
      setOpeningPaths((current) => {
        const next = new Set(current);
        next.delete(log.path);
        return next;
      });
    }
  };

  const copy = async (value: string, message: string) => {
    try {
      await copyText(value);
      setNotice(message);
      window.setTimeout(() => setNotice(''), 2_400);
    } catch {
      setError('Your system did not allow BaudTide to copy to the clipboard.');
    }
  };

  const saveCopy = async (log: SavedLog) => {
    if (deletedLogPaths.current.has(log.path) || savingInFlight.current.has(log.path)) return;
    savingInFlight.current.add(log.path);
    setSavingPaths((current) => new Set(current).add(log.path));
    try {
      const savedPath = await saveNativeSavedLog(log.path);
      if (!savedPath) return;
      setNotice(`Saved a copy to ${savedPath}.`);
      window.setTimeout(() => setNotice(''), 3_600);
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save a copy of that log.');
    } finally {
      savingInFlight.current.delete(log.path);
      setSavingPaths((current) => {
        const next = new Set(current);
        next.delete(log.path);
        return next;
      });
    }
  };

  const requestDeletion = (log: SavedLog, trigger: HTMLButtonElement) => {
    if (isActiveCapture(log)) {
      setError('This capture is still recording. Disconnect its serial session before deleting it.');
      return;
    }
    if (openingInFlight.current.has(log.path) || savingInFlight.current.has(log.path)) {
      setError('Wait for the current preview or save operation to finish before deleting this log.');
      return;
    }
    deleteTrigger.current = trigger;
    setDeletionError('');
    setPendingDeletion(log);
  };

  const deleteLog = async (log: SavedLog) => {
    if (deleteInFlight.current) return;
    const latestLog = latestLogsByPath.get(log.path) ?? log;
    if (isActiveCapture(latestLog)) {
      const message = 'This capture is still recording. Disconnect its serial session before deleting it.';
      setDeletionError(message);
      setError(message);
      void refresh();
      return;
    }
    deleteInFlight.current = log.path;
    setDeleting(log.path);
    setDeletionError('');
    try {
      await deleteNativeSavedLog(log.path);
      try { setNotebooks(removeCaptureNotebook(log.path)); }
      catch (reason) { setNotebookError(`Capture deleted, but notebook cleanup failed. ${reason instanceof Error ? reason.message : ''}`); }
      try { setOrganization(removeCaptureOrganization(log.path)); }
      catch (reason) { if (reason instanceof CaptureOrganizationReadError) setOrganizationUnavailable(true); setOrganizationError(`Capture deleted, but local tags and favorites could not be cleaned up. ${reason instanceof Error ? reason.message : ''}`); }
      deletedLogPaths.current.add(log.path);
      previewSequence.current += 1;
      setListing((current) => ({ ...current, logs: current.logs.filter((candidate) => candidate.path !== log.path) }));
      setSearchResponse((current) => current && {
        ...current,
        response: { ...current.response, results: current.response.results.filter((result) => result.log.path !== log.path) },
      });
      setSelected((current) => current?.path === log.path ? null : current);
      setPendingDeletion(null);
      setLibraryRevision((current) => current + 1);
      setNotice(`Deleted ${log.fileName}.`);
      window.setTimeout(() => setNotice(''), 2_400);
      setError('');
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Could not delete that saved log.';
      setDeletionError(message);
      setError(message);
      void refresh();
    } finally {
      deleteInFlight.current = null;
      setDeleting(null);
    }
  };

  const pendingDeletionIsActive = pendingDeletion
    ? isActiveCapture(latestLogsByPath.get(pendingDeletion.path) ?? pendingDeletion)
    : false;

  useEffect(() => {
    if (!pendingDeletion) return undefined;
    const trigger = deleteTrigger.current;
    const focusTimer = window.setTimeout(() => deleteCancelButton.current?.focus(), 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deleteInFlight.current) {
        event.preventDefault();
        setPendingDeletion(null);
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(
        deleteDialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex="-1"])') ?? [],
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!deleteDialog.current?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
      if (trigger?.isConnected) trigger.focus();
      else refreshButton.current?.focus();
    };
  }, [pendingDeletion]);

  if (!nativeEnabled) {
    return <section className="sd-saved-logs" aria-labelledby="saved-logs-preview-title">
      <header className="sd-saved-logs-header"><div><h1 id="saved-logs-preview-title">Saved logs</h1></div></header>
      <section className="sd-saved-logs-empty">
        <div aria-hidden="true"><FileText size={26} /></div>
        <h2>Browse captures in the desktop app</h2>
        <p>BaudTide saves serial captures on the computer that recorded them.</p>
      </section>
    </section>;
  }

  return <section className="sd-saved-logs" aria-label="Saved serial logs">
    <header className="sd-saved-logs-header">
      <div><h1>Saved logs</h1><p>Browse and organize local captures. Recording starts with every live terminal.</p></div>
      <div className="bt-bundle-header-actions"><button className="sd-secondary-button" type="button" ref={examplesHeaderButton} disabled={bundleBusy} aria-expanded={examplesVisible} aria-controls="example-capture-gallery" onClick={(event) => { examplesTrigger.current = event.currentTarget; setExamplesVisible(!examplesVisible); }}>Examples</button><button className="sd-primary-button" type="button" disabled={bundleBusy} onClick={() => void importBundle()}><Upload size={16} /> Import bundle</button><button ref={refreshButton} className="sd-secondary-button" type="button" onClick={() => void refresh({ showSpinner: true, rerunSearch: true })} disabled={isRefreshing}><RefreshCw className={isRefreshing ? 'sd-spin' : ''} size={16} /> Refresh</button></div>
    </header>

    {organizationError && <div className="bt-capture-organization-error" role="alert"><span>{organizationError}</span><button className="sd-secondary-button" type="button" onClick={reloadOrganization}>Retry organization</button></div>}

    {examplesVisible && <ExampleCaptureGallery busy={bundleBusy} onImport={(id) => void importBundle(id)} onClose={() => { setExamplesVisible(false); (examplesTrigger.current?.isConnected ? examplesTrigger.current : examplesHeaderButton.current)?.focus(); }} />}
    {importedCapturePath && logs.some(log => log.path === importedCapturePath) && <div className="bt-examples-imported" role="status"><Check size={16} /><span>Capture ready to inspect.</span><button className="sd-secondary-button" type="button" onClick={() => { const log = logs.find(item => item.path === importedCapturePath); if (log) onOpenInVisualize(log); }}>Open imported capture</button></div>}

    {error && <div className="sd-saved-logs-alert" role="alert"><AlertTriangle size={16} /> {error}</div>}
    {searchError && <div className="sd-saved-logs-alert" role="alert"><AlertTriangle size={16} /> {searchError}</div>}
    {pendingBundles.length > 0 && <section className="bt-bundle-recovery" aria-label="Imports needing attention"><div><strong>Finish restoring imported captures</strong><p>The captures are saved. Retry to restore their notes and decoder profiles. If notes cannot be saved, you can skip importing them.</p></div><div>{pendingBundles.map((pending) => <span className="bt-bundle-recovery-actions" key={pending.id}><button className="sd-secondary-button" type="button" disabled={bundleBusy} onClick={() => void retryBundle(pending)}>Retry {pending.metadata.name}</button>{pending.metadata.notes.length > 0 && <button className="sd-secondary-button" type="button" disabled={bundleBusy} onClick={() => void retryBundle(pending, true)}>Skip note import</button>}</span>)}</div></section>}

    {activeCount > 0 && <section className="sd-active-capture-summary"><span><Radio size={17} /></span><div><strong>{activeCount === 1 ? '1 capture is active' : `${activeCount} captures are active`}</strong><p>Its raw log is already listed below and grows while monitoring continues.</p></div><button type="button" onClick={() => void refresh()}>Update size</button></section>}

    <section className="sd-saved-logs-toolbar">
      <label className="sd-saved-logs-search"><Search size={17} aria-hidden="true" /><input ref={searchInput} aria-label="Search metadata and captured content" name="capture-search" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search metadata and captured content" /></label>
      <label className="sd-saved-logs-search-scope"><input type="checkbox" checked={fullSearch} onChange={(event) => setFullSearch(event.target.checked)} /><span>Search complete captures</span></label>
      {isSearching && fullSearch && <button className="sd-secondary-button" type="button" onClick={cancelCompleteSearch}>Cancel search</button>}
      <span className="sd-saved-logs-count">{isSearching ? 'Searching…' : `${organizedLogs.length} ${organizedLogs.length === 1 ? 'log' : 'logs'}`}</span>
    </section>

    <section className="sd-saved-log-organizer" aria-label="Organize saved logs">
      <div className="sd-saved-log-state-filters" role="group" aria-label="Filter saved logs by state">
        {(Object.keys(logStateFilterLabels) as LogStateFilter[]).map((filter) => <button
          className={stateFilter === filter ? 'is-selected' : ''}
          type="button"
          key={filter}
          aria-pressed={stateFilter === filter}
          onClick={() => setStateFilter(filter)}
        >{logStateFilterLabels[filter]} <span>{stateFilterCounts[filter]}</span></button>)}
      </div>
      <div className="sd-saved-log-sort-control">
        <span className="sd-saved-log-sort-label">Sort</span>
        <ThemedSelect value={sort} options={logSortOptions} placeholder="Newest first" label="Sort saved logs" compact onChange={(value) => setSort(value as LogSort)} />
        {hasActiveOrganization && <button className="sd-saved-log-reset" type="button" onClick={resetOrganization}>Reset organization</button>}
      </div>
      <CaptureViewsControls filters={{ query, fullSearch, state: stateFilter, sort, favoritesOnly, tag: tagFilter, notebookQuery }} filtersUnavailable={organizationUnavailable || notebookUnavailable} onApply={filters => { setQuery(filters.query); setFullSearch(filters.fullSearch); setStateFilter(filters.state); setSort(filters.sort); setFavoritesOnly(filters.favoritesOnly); setTagFilter(filters.tag); setNotebookQuery(filters.notebookQuery); }}><button type="button" className="sd-secondary-button" aria-pressed={favoritesOnly} disabled={organizationUnavailable} onClick={() => setFavoritesOnly(!favoritesOnly)}>Favorites</button><label>Tag<select ref={organizationFilter} aria-label="Filter captures by tag" value={tagFilter} disabled={organizationUnavailable} onChange={event => setTagFilter(event.target.value)}><option value="">All tags</option>{tagOptions.map(tag => <option key={tag} value={tag}>{tag}</option>)}</select></label></CaptureViewsControls>
    </section>
    <div className="bt-library-tools"><label>Find in notebooks and tags<input type="search" value={notebookQuery} onChange={event => setNotebookQuery(event.target.value)} placeholder="Firmware, test conditions, or tag…" disabled={notebookUnavailable || organizationUnavailable} /></label><p>Filters local titles, notes, and tags. Use the capture search above for serial output.</p></div>
    {notebookError && <div className="bt-capture-organization-error" role="alert">{notebookError}<button type="button" className="sd-secondary-button" onClick={reloadNotebooks}>Retry notebooks</button></div>}
    <CaptureInventoryExport logs={organizedLogs} notebooks={notebooks} organization={organization} disabled={isLoading || isRefreshing || isSearching || notebookUnavailable || organizationUnavailable || !!error || !!searchError} onExport={() => setNotice('Inventory download requested.')} />
    {activeSearchResponse && <p className="sd-saved-logs-search-note">{describeSearchResponse(activeSearchResponse)}</p>}

    {isLoading || (isSearching && !activeSearchResponse) ? <div className="sd-saved-logs-loading"><LoaderCircle className="sd-spin" size={21} /> {isLoading ? 'Loading local captures…' : fullSearch ? 'Searching and refreshing the local text index…' : 'Searching local captures…'}</div>
      : organizedLogs.length ? <div className="sd-saved-log-list" role="list">
        {organizedLogs.map((log) => {
          const searchResult = searchResultsByPath.get(log.path);
          const firstSnippet = searchResult?.contentMatches[0]?.snippet;
          const matchOffsets = searchResult?.contentMatches.flatMap(({ source, byteOffset }) =>
            source === 'content' && typeof byteOffset === 'number' && Number.isSafeInteger(byteOffset) && byteOffset >= 0 ? [byteOffset] : []);
          const isOpening = openingPaths.has(log.path);
          const isSaving = savingPaths.has(log.path);
          const isActive = isActiveCapture(log);
          const isBusy = isOpening || isSaving || isDeleting === log.path;
          const reconnectDefaults = reconnectDefaultsForLog(log);
          const displayName = notebooks[log.path]?.title || log.sessionName;
          return <div className="sd-saved-log-row" role="listitem" key={log.path}>
          <div className={`sd-saved-log-icon ${log.state}`}><FileText size={20} /></div>
          <div className="sd-saved-log-primary">
            <div className="sd-saved-log-name"><strong>{displayName}</strong>{log.state === 'capturing' && <span><i /> Capturing now</span>}{log.state === 'error' && <span className="is-error">Ended with error</span>}{log.state === 'quota-reached' && <span className="is-error">Stopped at storage limit</span>}{log.state === 'interrupted' && <span className="is-muted">Capture interrupted</span>}</div>
            <p>{log.port ? `${log.port} · ${log.baudRate?.toLocaleString()} baud` : log.metadataAvailable ? 'Connection metadata unavailable' : 'Legacy capture · metadata unavailable'}</p>
            <small>{notebooks[log.path]?.title ? `${log.sessionName} · ` : ''}{log.fileName}</small>
            {firstSnippet && <mark className="sd-saved-log-match">{firstSnippet}</mark>}
            {searchResult && searchResult.contentMatchCount > 1 && <small className="sd-saved-log-match-count">{searchResult.contentMatchCount} content matches in searched bytes</small>}
            {activeSearch && searchResult && !!matchOffsets?.length && <button className="sd-saved-log-match-trigger" type="button" aria-haspopup="dialog" aria-label={`Inspect matches in ${log.fileName}`} disabled={isDeleting === log.path} onClick={(event) => {
              matchTrigger.current = event.currentTarget;
              previewSequence.current += 1;
              setMatchSelection({ path: log.path, name: displayName, fileName: log.fileName, query: activeSearch.query, offsets: matchOffsets, matchCount: searchResult.contentMatchCount });
            }}><TextSearch size={16} aria-hidden="true" /> Inspect {matchOffsets.length === 1 ? 'match' : 'matches'}</button>}
          </div>
          <div className="sd-saved-log-meta"><span><Clock3 size={14} /> {formatCapturedAt(log.startedAt ?? log.modifiedAt)}</span><span><HardDrive size={14} /> {formatBytes(log.sizeBytes)}</span>{log.endedAt && <span>Ended {formatCapturedAt(log.endedAt)}</span>}</div>
          <div className="sd-saved-log-actions">{reconnectDefaults && <button className="sd-secondary-button sd-saved-log-reconnect" type="button" onClick={() => onReconnectWithSettings(reconnectDefaults)} title="Open reconnect setup with this capture's saved settings; no device is opened yet." aria-label={`Reconnect ${log.sessionName} with saved settings. Opens setup and does not open a device yet.`}><Radio size={15} /> Reconnect setup</button>}<button className="sd-secondary-button sd-saved-log-visualize" type="button" onClick={() => onOpenInVisualize(log)} disabled={isDeleting === log.path}><FileText size={15} /> Open in Visualize</button><button className="sd-secondary-button" type="button" onClick={() => void openLog(log)} disabled={isOpening || isDeleting === log.path}>{isOpening ? <LoaderCircle className="sd-spin" size={15} /> : <FileText size={15} />} Preview</button><button className="sd-secondary-button" type="button" onClick={() => void saveCopy(log)} disabled={isSaving || isDeleting === log.path}>{isSaving ? <LoaderCircle className="sd-spin" size={15} /> : <Save size={15} />} Save copy</button><button className="sd-secondary-button" type="button" onClick={() => void reviewBundle(log)} disabled={isActive || isBusy || bundleBusy} title={isActive ? 'Disconnect before exporting a bundle' : 'Review capture bundle'}><Archive size={15} /> Export bundle</button><button className="sd-saved-log-delete" type="button" onClick={(event) => requestDeletion(log, event.currentTarget)} disabled={isActive || isBusy || bundleBusy} title={isActive ? 'Disconnect this active session before deleting its capture' : isBusy ? 'Wait for the current log operation to finish' : 'Delete saved log'} aria-label={`Delete ${log.fileName}`}><Trash2 size={15} /> Delete</button><button className="sd-saved-log-copy" type="button" onClick={() => void copy(log.path, 'Log file path copied.')} disabled={isDeleting === log.path} title="Copy log file path" aria-label={`Copy path for ${log.fileName}`}><Copy size={16} /></button></div>
          <CaptureNotebook name={log.sessionName} value={notebooks[log.path]} disabled={notebookUnavailable || isBusy} onSave={value => { const next = saveCaptureNotebook(log.path, value); setNotebooks(next); setNotebookError(''); setNotice(`Notebook saved for ${log.sessionName}.`); organizationFocusPath.current = log.path; }} />
          <CaptureOrganizationControls name={log.sessionName} favorite={organization[log.path]?.favorite ?? false} tags={organization[log.path]?.tags ?? []} disabled={organizationUnavailable || isBusy} editing={editingOrganizationPath === log.path} onEditingChange={editing => setEditingOrganizationPath(editing ? log.path : '')} onFavorite={() => { try { const next = setCaptureFavorite(log.path, !organization[log.path]?.favorite); organizationFocusPath.current = log.path; setOrganization(next); setOrganizationError(''); } catch (reason) { reportOrganizationError(reason); } }} onTags={text => { try { const next = setCaptureTags(log.path, text); organizationFocusPath.current = log.path; setOrganization(next); setOrganizationError(''); } catch (reason) { reportOrganizationError(reason); throw reason; } }} />
        </div>;
        })}
      </div> : <section className="sd-saved-logs-empty"><div><FolderOpen size={26} /></div><h2>{logs.length ? searchedLogs.length ? 'No logs match that organization.' : 'No logs match that search.' : 'No saved captures yet.'}</h2><p>{logs.length ? searchedLogs.length ? 'Adjust the state, favorites, or tag filters, or reset organization to show all matching captures.' : 'Clear or adjust the search to see your local capture library.' : 'Start a serial session or explore an example capture without connecting a device.'}</p>{logs.length ? searchedLogs.length ? <button className="sd-secondary-button" type="button" onClick={resetOrganization}>Reset organization</button> : <button className="sd-secondary-button" type="button" onClick={() => setQuery('')}>Clear search</button> : <nav className="bt-bundle-empty-actions" aria-label="Get started"><button className="sd-primary-button" type="button" onClick={onRequestConnection}><Radio size={16} /> Start monitoring</button><button className="sd-secondary-button" type="button" disabled={bundleBusy} onClick={(event) => { examplesTrigger.current = event.currentTarget; setExamplesVisible(true); }}>Try example capture</button></nav>}</section>}

    {matchSelection && <SavedLogMatchInspector selection={matchSelection} onClose={() => {
      setMatchSelection(null);
      (matchTrigger.current?.isConnected ? matchTrigger.current : searchInput.current)?.focus({ preventScroll: true });
    }} onRefresh={() => {
      setMatchSelection(null);
      setLibraryRevision((current) => current + 1);
      searchInput.current?.focus({ preventScroll: true });
    }} />}
    {selected && <div className="sd-log-preview-backdrop" role="presentation" onMouseDown={() => setSelected(null)}><section className="sd-log-preview" role="dialog" aria-modal="true" aria-label={`${selected.sessionName} log preview`} onMouseDown={(event) => event.stopPropagation()}><header><div><p>RAW LOG PREVIEW</p><h2>{selected.sessionName}</h2><span>{selected.port ?? selected.fileName} · {formatBytes(selected.sizeBytes)}</span></div><button type="button" className="sd-saved-log-copy" aria-label="Close preview" onClick={() => setSelected(null)}><X size={18} /></button></header>{selected.truncated && <div className="sd-log-preview-note"><AlertTriangle size={15} /> Showing the first 1 MB for a responsive preview. The full raw capture remains at the file path below.</div>}<pre>{selected.text || 'The capture has not received any bytes yet.'}</pre><footer><code>{selected.path}</code><div><button className="sd-secondary-button" type="button" onClick={() => void copy(selected.path, 'Log file path copied.')}><FolderOpen size={15} /> Copy path</button><button className="sd-secondary-button" type="button" onClick={() => { onOpenInVisualize(selected); setSelected(null); }}><FileText size={15} /> Open in Visualize</button><button className="sd-primary-button" type="button" onClick={() => void copy(selected.text, 'Preview text copied.')}><Copy size={15} /> Copy preview</button></div></footer></section></div>}
    {pendingDeletion && <div className="sd-log-preview-backdrop" role="presentation" onMouseDown={() => !deleteInFlight.current && setPendingDeletion(null)}><section ref={deleteDialog} className="sd-log-delete-confirm" role="alertdialog" aria-modal="true" aria-labelledby="delete-log-title" aria-describedby="delete-log-description" aria-busy={Boolean(isDeleting)} onMouseDown={(event) => event.stopPropagation()}><div className="sd-log-delete-icon"><AlertTriangle size={21} /></div><div><p>DELETE SAVED LOG</p><h2 id="delete-log-title">Delete {pendingDeletion.fileName}?</h2><span id="delete-log-description">This permanently removes the raw capture from BaudTide’s local log library. It cannot be undone.</span></div>{pendingDeletionIsActive && <div className="sd-log-delete-error" role="alert">This capture is recording now. Disconnect its serial session before deleting it.</div>}{deletionError && !pendingDeletionIsActive && <div className="sd-log-delete-error" role="alert">{deletionError}</div>}<div className="sd-log-delete-actions"><button ref={deleteCancelButton} className="sd-secondary-button" type="button" onClick={() => setPendingDeletion(null)} disabled={Boolean(isDeleting)}>Cancel</button><button className="sd-saved-log-delete" type="button" onClick={() => void deleteLog(pendingDeletion)} disabled={Boolean(isDeleting) || pendingDeletionIsActive}>{isDeleting ? <LoaderCircle className="sd-spin" size={15} /> : <Trash2 size={15} />} {isDeleting ? 'Deleting…' : 'Delete log'}</button></div></section></div>}
    {notice && <div className="sd-saved-logs-notice" role="status" aria-live="polite"><Check size={15} /> {notice}</div>}
    {bundleReview && <CaptureBundleReview captureName={bundleReview.log.sessionName} sizeBytes={bundleReview.log.sizeBytes} noteCount={bundleReview.notes.length} timing={bundleReview.timing} profiles={bundleReview.profiles} busy={bundleBusy} error={bundleError} onCancel={() => setBundleReview(null)} onExport={(id) => void exportBundle(id)} />}
  </section>;
}
