SET LOCAL ROLE fs_system;--> statement-breakpoint
-- Preserve every surviving keyed report at its own time, not merely the latest one. Historical
-- reads need the reports within their bound even after the corresponding telemetry expires.
-- Restorations stay unreported; an equal later real report is nevertheless durable evidence.
-- Each report looks up, per key it named, the change in force just before it, through the primary
-- key; a report without keys counts for every key of its unit.
INSERT INTO sensor_change (org_id, ident, key, at, value, reported)
SELECT report.org_id, report.ident, named.key, report.at, held.value, true
FROM telemetry report
LEFT JOIN param_keys p ON p.org_id = report.org_id AND p.ident = report.ident AND p.id = report.keys_id
CROSS JOIN LATERAL (
  SELECT unnest(p.keys) AS key WHERE report.keys_id IS NOT NULL
  UNION ALL
  SELECT every.key FROM (SELECT DISTINCT org_id, ident, key FROM sensor_change) every
  WHERE report.keys_id IS NULL AND every.org_id = report.org_id AND every.ident = report.ident
) named
CROSS JOIN LATERAL (
  SELECT s.value FROM sensor_change s
  WHERE s.org_id = report.org_id AND s.ident = report.ident AND s.key = named.key AND s.at < report.at
  ORDER BY s.at DESC LIMIT 1
) held
ON CONFLICT DO NOTHING;--> statement-breakpoint
RESET ROLE;
