import type { SavedLog } from '../serial/serial';
import type { CaptureNotebooks } from './captureNotebook';
import type { CaptureOrganizationLibrary } from './captureOrganization';
function cell(value: unknown) {
  let text=String(value ?? '');
  // Keep spreadsheet applications from evaluating user/device text as formulas.
  if (/^[\s]*[=+\-@]/u.test(text)) text="'"+text;
  return /[",\r\n]/u.test(text) ? '"'+text.replace(/"/gu,'""')+'"' : text;
}
const inventoryHeader = 'experiment_title,capture_name,file_name,state,started_at,ended_at,modified_at,size_bytes,baud_rate,favorite,tags,notes\r\n';

/** Keep the filtered order and never include filesystem paths or capture bytes. */
export function captureInventoryCsvParts(logs: readonly SavedLog[], notebooks: CaptureNotebooks, organization: CaptureOrganizationLibrary) {
  const parts: string[] = [];
  let part = inventoryHeader;
  for (const log of logs) {
    const notebook = notebooks[log.path];
    const entry = organization[log.path];
    part += [
      notebook?.title, log.sessionName, log.fileName, log.state, log.startedAt, log.endedAt,
      log.modifiedAt, log.sizeBytes, log.baudRate, entry?.favorite ? 'true' : 'false',
      entry?.tags.join('; '), notebook?.notes,
    ].map(cell).join(',') + '\r\n';
    // Let Blob encode one group at a time without flattening the entire CSV.
    if (part.length >= 64 * 1024) {
      parts.push(part);
      part = '';
    }
  }
  if (part) parts.push(part);
  return parts;
}

export function captureInventoryCsv(logs: readonly SavedLog[], notebooks: CaptureNotebooks, organization: CaptureOrganizationLibrary) {
  return captureInventoryCsvParts(logs, notebooks, organization).join('');
}
