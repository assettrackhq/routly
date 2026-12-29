// The receipt after closing tells sent, queued and not received units apart; sent includes answered.
import type { CommandTemplateRun } from '@routly/contract';
import { m } from '@/paraglide/messages.js';

export function receiptOf(answer: CommandTemplateRun) {
  const sent = answer.targets.filter(
    (one) => one.refusal === null && (one.state === 'sent' || one.state === 'answered'),
  ).length;
  const queued = answer.targets.filter(
    (one) => one.refusal === null && one.state === 'queued',
  ).length;
  const missed = answer.targets.length - sent - queued;
  if (missed === 0 && queued === 0)
    return {
      // "The group" would be wrong once somebody was left out of it.
      text:
        answer.targets.length < answer.unitIds.length
          ? m.commands_receipt_group_sent_part({ count: sent })
          : m.commands_receipt_group_sent(),
      failed: false,
    };
  if (sent === 0 && missed === 0) {
    return { text: m.commands_receipt_group_queued({ count: queued }), failed: false };
  }
  if (sent === 0 && queued === 0) {
    return { text: m.commands_receipt_group_failed({ count: missed }), failed: true };
  }
  if (sent > 0 && queued > 0 && missed > 0)
    return {
      text: m.commands_receipt_group_sent_queued_missed({ sent, queued, missed }),
      failed: false,
    };
  if (sent > 0 && queued > 0)
    return { text: m.commands_receipt_group_sent_queued({ sent, queued }), failed: false };
  if (sent > 0 && missed > 0)
    return { text: m.commands_receipt_group_sent_missed({ sent, missed }), failed: false };
  return {
    text: m.commands_receipt_group_queued_missed({ queued, missed }),
    failed: false,
  };
}
