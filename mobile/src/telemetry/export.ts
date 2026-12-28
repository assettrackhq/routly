// Exporting raw telemetry: GET /v1/vehicles/{id}/sensors/series?every=1 returns every message in
// the window, up to the server's cap, and the file is written into the shared Routly handoff
// namespace before the system sheet opens it. A truncated answer names the file incomplete.
import { ApiError, call } from '@/api/client';
import type { SensorSeries } from '@/api/schema';
import { createHandoffFile, handoffFile, removeHandoffFile } from '@/media/handoff';
import { exportFailure } from '@/reports/export';
import {
  type ExportFormat,
  exportMime,
  exportRows,
  telemetryCsv,
  telemetryFilename,
  telemetryJson,
  type Window,
} from './model';

export { exportFailure };

/** The exact series read the export uses: every message, unthinned, in the current window. */
export const telemetrySeries = (
  base: string,
  id: string,
  window: Window,
  signal?: AbortSignal,
): Promise<SensorSeries> =>
  call(base, 'get', '/v1/vehicles/{id}/sensors/series', {
    params: { id },
    query: { from: window.from, to: window.to, every: '1' },
    signal,
  });

export interface TelemetryExport {
  filename: string;
  truncated: boolean;
}

/** Writes the already fetched series into the handoff file and opens the system share sheet. */
export async function shareTelemetrySeries(
  id: string,
  window: Window,
  series: SensorSeries,
  format: ExportFormat,
  signal?: AbortSignal,
): Promise<TelemetryExport> {
  if (signal?.aborted) throw new ApiError(0, 'The request was cancelled.', true);
  const rows = exportRows(series);
  const text = format === 'csv' ? telemetryCsv(rows) : telemetryJson(rows);
  const truncated = series.truncated === true;
  const filename = telemetryFilename(id, window, format, truncated);
  const destination = createHandoffFile(`.${format}`, filename);
  let handedOff = false;
  try {
    await destination.write(new TextEncoder().encode(text));
    await handoffFile(destination, exportMime(format), filename, signal);
    handedOff = true;
  } finally {
    if (!handedOff) removeHandoffFile(destination);
  }
  return { filename: destination.name, truncated };
}
