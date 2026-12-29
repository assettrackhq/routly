// Every number an install might want different, with its own name and the reason it exists.
// Arithmetic (milliseconds in a minute) and wire constants (the session cookie's name) are not
// limits and stay where they are used.

/**
 * Expo inlines `process.env.EXPO_PUBLIC_*` at build time, and only where the property is written
 * out literally: a lookup by a computed name reads nothing. Each limit therefore names its own
 * variable here, which is also why this table is the only place that reads the environment.
 */
const num = (raw: string | undefined, fallback: number): number => {
  const read = Number(raw);
  return Number.isFinite(read) && read > 0 ? read : fallback;
};

export const LIMITS = {
  /** How often the fleet and the event board ask again. A fleet of a few hundred units on a
   *  mobile connection is the case this is tuned for; an install watching more can raise it. */
  pollMs: num(process.env.EXPO_PUBLIC_FS_POLL_MS, 15_000),

  /** How often an open visit's elapsed time redraws while the zone screen is watched; the answer
   *  itself stays on the install's poll, so this only moves the displayed duration. */
  openVisitTickMs: num(process.env.EXPO_PUBLIC_FS_OPEN_VISIT_TICK_MS, 1_000),

  /** A call that has not answered by now has failed as far as a person walking is concerned. */
  timeoutMs: num(process.env.EXPO_PUBLIC_FS_TIMEOUT_MS, 20_000),

  /** Total attempts for an idempotent JSON read. Writes are never repeated by the transport. */
  readAttempts: num(process.env.EXPO_PUBLIC_FS_READ_ATTEMPTS, 3),

  /** The pause before a read is tried again when the install gave no Retry-After. */
  retryPauseMs: num(process.env.EXPO_PUBLIC_FS_RETRY_PAUSE_MS, 250),

  /** Longest Retry-After pause between read attempts. Five seconds keeps both pauses of a
   *  three-attempt read inside the default polling interval, so a refusal can reach the screen
   *  before the next poll; ordinary server-directed pauses stay unchanged. */
  retryAfterMaxMs: num(process.env.EXPO_PUBLIC_FS_RETRY_AFTER_MAX_MS, 5_000),

  /** A search waits for a pause in typing before it asks the install, so a name is one request
   *  and not one per letter. */
  searchPauseMs: num(process.env.EXPO_PUBLIC_FS_SEARCH_PAUSE_MS, 300),

  /** Search asks for its own smaller page so five independently loading groups do not turn one
   *  keystroke into five full boards. It is a product threshold, not a silent truncation. */
  searchPageSize: num(process.env.EXPO_PUBLIC_FS_SEARCH_PAGE_SIZE, 10),

  /** Vehicles and Saved Reports have no contract search query: they are fully read then filtered
   *  on the phone. The screen names this explicit cap, so no unseen match is claimed absent. */
  localSearchMatches: num(process.env.EXPO_PUBLIC_FS_LOCAL_SEARCH_MATCHES, 50),

  /** Cards and clips per page. One screenful and a little, so the first page draws fast. */
  pageSize: num(process.env.EXPO_PUBLIC_FS_PAGE_SIZE, 25),

  /** How far back the day picker on the track screen offers to go. */
  historyDays: num(process.env.EXPO_PUBLIC_FS_HISTORY_DAYS, 14),

  /** Days the raw-message day strip asks for, ending today. A fortnight matches the track picker. */
  telemetryDays: num(process.env.EXPO_PUBLIC_FS_TELEMETRY_DAYS, 14),

  /** Periods offered for one unit's sensor history, in days, within the install's longest window. */
  sensorShortDays: num(process.env.EXPO_PUBLIC_FS_SENSOR_SHORT_DAYS, 1),
  sensorDays: num(process.env.EXPO_PUBLIC_FS_SENSOR_DAYS, 7),
  sensorLongDays: num(process.env.EXPO_PUBLIC_FS_SENSOR_LONG_DAYS, 30),

  /** The install thins a chart series to at most this many points; the table pages every returned
   *  point instead of mounting the whole window at once. The default matches the server's own. */
  sensorChartPoints: num(process.env.EXPO_PUBLIC_FS_SENSOR_CHART_POINTS, 1000),
  sensorTableRows: num(process.env.EXPO_PUBLIC_FS_SENSOR_TABLE_ROWS, 25),

  /** A driver's compliance opens over this many days: the stretch one driver card download is due
   *  to cover. A person asks for the shorter and longer periods offered around it. */
  tachoComplianceDays: num(process.env.EXPO_PUBLIC_FS_TACHO_COMPLIANCE_DAYS, 28),

  /** Days back the unit-tracking picker offers for a start day. A tachograph year is the longest
   *  stretch one card or vehicle unit holds, so a year back reaches every day a file may name. */
  tachoTrackingDays: num(process.env.EXPO_PUBLIC_FS_TACHO_TRACKING_DAYS, 365),

  /** Mirrors the server's default FS_TACHO_FILE_MB (16 MB) so a huge pick is refused before its
   *  bytes are read into memory; the server still answers 413 for any other limit. */
  tachoUploadBytes: num(process.env.EXPO_PUBLIC_FS_TACHO_FILE_MB, 16) * 1024 * 1024,

  /** The server trims an upload name and keeps at most this many characters; reconciliation
   *  compares the same stored name the install would have kept. */
  tachoFileNameChars: num(process.env.EXPO_PUBLIC_FS_LONGEST_NAME, 80),

  /** Pages read while snapshotting and re-reading the list around an upload. This protects the
   *  server from an unbounded scan, and reaching it leaves the result undecided rather than
   *  claiming a side. */
  tachoReconcilePages: num(process.env.EXPO_PUBLIC_FS_TACHO_RECONCILE_PAGES, 10),

  /** Units compared on one replay clock. Each is another track read, and three keeps one person's
   *  comparison legible on a phone; a further unit is refused with this reason. */
  replayUnits: num(process.env.EXPO_PUBLIC_FS_REPLAY_UNITS, 3),

  /** A silence longer than this between returned positions is a gap the replay names as one,
   *  rather than passing over as ordinary movement. Five minutes matches the console's parked
   *  threshold. */
  replayGapMs: num(process.env.EXPO_PUBLIC_FS_REPLAY_GAP_MS, 5 * 60 * 1000),

  /** How long one returned point or gap frame stays on the clock at 1×; 2× holds it half as long.
   *  Playback holds actual returned points, so the hold is the reading speed, not real-time motion. */
  replayHoldMs: num(process.env.EXPO_PUBLIC_FS_REPLAY_HOLD_MS, 1_000),

  /** How long the camera glides to the replay cursor while following. Reduced motion jumps instead. */
  replayFollowMs: num(process.env.EXPO_PUBLIC_FS_REPLAY_FOLLOW_MS, 250),

  /** How long the fleet camera glides to a followed unit when a tap starts or refreshes it. */
  fleetFollowMs: num(process.env.EXPO_PUBLIC_FS_FLEET_FOLLOW_MS, 250),

  /** Expansion past this zoom means clustered units share a spot too closely to separate, so list them. */
  clusterSpreadZoom: num(process.env.EXPO_PUBLIC_FS_CLUSTER_SPREAD_ZOOM, 14),

  /** The fit-the-fleet zoom cap: past this, one yard of parked vans fills the screen. */
  fitMaxZoom: num(process.env.EXPO_PUBLIC_FS_FIT_MAX_ZOOM, 13),

  /** A span narrower than this is one place, not a spread: it is centred instead of fitted. */
  fitMinSpanDeg: num(process.env.EXPO_PUBLIC_FS_FIT_MIN_SPAN_DEG, 0.01),
  /** A live stream the gateway hears nothing about for this long is closed, so it is asked again
   *  sooner. The console keeps the same beat. */
  keepaliveMs: num(process.env.EXPO_PUBLIC_FS_KEEPALIVE_MS, 25_000),

  /** How often a stream is asked for while the camera is still dialling in, and how far apart. */
  startTries: num(process.env.EXPO_PUBLIC_FS_START_TRIES, 3),
  startAgainMs: num(process.env.EXPO_PUBLIC_FS_START_AGAIN_MS, 2_500),

  /** A stream let go waits this long before it is stopped, in case the next screen takes it. */
  stopGraceMs: num(process.env.EXPO_PUBLIC_FS_STOP_GRACE_MS, 1_500),

  /** Tiles that play at once on the fleet grid. Each is a camera sending over its own SIM. */
  gridLive: num(process.env.EXPO_PUBLIC_FS_GRID_LIVE, 4),

  /** Seconds either side of a moment that a clip asked of the SD card covers. */
  clipPadS: num(process.env.EXPO_PUBLIC_FS_CLIP_PAD_S, 30),

  /** How long a result row reads the pull queue after "Get clip" for the stored file id. A fresh
   *  ask is queued with no files, and a camera that never dials in inside this window stays under
   *  Videos › Pulled rather than keeping the row polling the install for good. */
  clipWatchMs: num(process.env.EXPO_PUBLIC_FS_CLIP_WATCH_MS, 2 * 60 * 1000),

  /** Queue pages one clip watch round may read looking for the watched request. A fresh ask can
   *  reuse an older unfinished pull further down the newest-first list, so one page is not enough;
   *  four pages cover the newest hundred pulls of the unit without letting a watch walk the whole
   *  history on every poll. */
  clipWatchPages: num(process.env.EXPO_PUBLIC_FS_CLIP_WATCH_PAGES, 4),

  /** Seconds either side of an event that its speed chart reads. */
  chartPadS: num(process.env.EXPO_PUBLIC_FS_CHART_PAD_S, 60),

  /** Days a shared link stays open when nobody picks otherwise. */
  shareDays: num(process.env.EXPO_PUBLIC_FS_SHARE_DAYS, 7),

  /** How long a file already handed to another app stays available through its granted URI. Expo's
   * native share callback gives no recipient-consumption evidence; 24 hours matches its own
   * incoming-share cache policy, after which the OS-managed cache copy is reclaimed. */
  shareFileRetentionMs: num(
    process.env.EXPO_PUBLIC_FS_SHARE_FILE_RETENTION_MS,
    24 * 60 * 60 * 1000,
  ),
} as const;
