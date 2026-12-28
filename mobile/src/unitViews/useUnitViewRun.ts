import { useEffect, useRef, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { ApiError, call } from '@/api/client';
import type { RanWidget, UnitCard } from '@/api/schema';
import { useSession } from '@/api/session';
import { isReport } from './model';

interface State {
  key: string;
  answer: RanWidget | null;
  error: string | null;
  pending: boolean;
}
const INITIAL: State = { key: '', answer: null, error: null, pending: false };

/** The draft run is an immediate calculation, never a save or a dashboard mutation. */
export function useUnitViewRun(
  card: UnitCard,
  unitIds: string[],
  groupIds: string[] = [],
  active = true,
) {
  const { base, lost } = useSession();
  const access = useAccess();
  const decision = accessDecision(access, 'report.run');
  const report = isReport(card) && active;
  const unitKey = unitIds.join(',');
  const groupKey = groupIds.join(',');
  const ready = decision.state === 'ready';
  const [attempt, retry] = useState(0);
  const [state, setState] = useState(INITIAL);
  const serial = useRef(0);
  // One identity covers every request input, so a same-key saved edit cannot reuse an old answer.
  const question = JSON.stringify([base, card, unitKey, groupKey, attempt]);
  useEffect(() => {
    if (!report || !ready) return;
    const controller = new AbortController();
    const ids = unitKey ? unitKey.split(',') : [];
    const groups = groupKey ? groupKey.split(',') : [];
    const own = ++serial.current;
    void (async () => {
      setState({ key: question, answer: null, error: null, pending: true });
      try {
        const screen = await call(base, 'post', '/v1/dashboards/run', {
          body: {
            definition: {
              cards: [card],
              parameters: { range: '7d', unitIds: ids, groupIds: groups },
            },
            range: '7d',
            unitIds: ids,
            groupIds: groups,
          },
          signal: controller.signal,
        });
        if (own !== serial.current) return;
        const answer = screen.widgets.find((widget) => widget.id === card.key);
        if (!answer || answer.error) {
          setState({
            key: question,
            answer: null,
            error:
              answer?.error ??
              'The install returned no answer for this card. Check its saved report in the console.',
            pending: false,
          });
          return;
        }
        setState({ key: question, answer, error: null, pending: false });
      } catch (error) {
        if (own !== serial.current || (error instanceof ApiError && error.cancelled)) return;
        if (error instanceof ApiError && error.status === 401) lost();
        setState({
          key: question,
          answer: null,
          error:
            error instanceof ApiError
              ? error.message
              : 'The install could not run this card. Try again.',
          pending: false,
        });
      }
    })();
    return () => controller.abort();
  }, [base, card, unitKey, groupKey, report, ready, question, lost]);

  const own = state.key === question;
  return {
    answer: ready && report && own ? state.answer : null,
    error: ready && report && own ? state.error : null,
    permission: report && decision.message ? decision.message : null,
    loading: report && (decision.state === 'loading' || (ready && (!own || state.pending))),
    reload: () => retry((value) => value + 1),
  };
}
