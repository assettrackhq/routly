import type { CommandTemplateCheck, CommandTemplateRun } from '@routly/contract';
import { m } from '@/paraglide/messages.js';

export function receiptOf(answer: CommandTemplateRun, check: CommandTemplateCheck) {
  const expected = new Set(check.refused.map((one) => one.unitId));
  const failures: string[] = [];
  let sent = 0;
  let queued = 0;
  for (const target of answer.targets) {
    if (target.refusal !== null && expected.has(target.unitId)) continue;
    if (target.refusal === null && (target.state === 'sent' || target.state === 'answered')) sent++;
    else if (target.refusal === null && target.state === 'queued') queued++;
    else failures.push(target.unitName);
  }
  if (!sent && !queued && !failures.length)
    return { text: m.commands_receipt_group_none(), failed: true };
  const receipt =
    sent && queued
      ? m.commands_receipt_group_sent_queued({ sent, queued })
      : sent
        ? m.commands_receipt_group_sent({ count: sent })
        : queued
          ? m.commands_receipt_group_queued({ count: queued })
          : '';
  if (!failures.length) return { text: receipt, failed: false };
  const first = failures.slice(0, 3).join(', ');
  const names =
    failures.length > 3
      ? m.commands_receipt_group_more({ names: first, count: failures.length - 3 })
      : first;
  return {
    text:
      sent || queued
        ? m.commands_receipt_group_partial({ receipt, names })
        : m.commands_receipt_group_failed({ names }),
    failed: true,
  };
}
