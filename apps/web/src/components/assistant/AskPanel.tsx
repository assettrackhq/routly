import type { AssistantAnswer, AssistantOutcome, AssistantProposal } from '@routly/contract';
import { assistantProtocol } from '@routly/contract/plain';
import { useRef, useState } from 'react';
import { api } from '@/api';
import { Check, CircleX, RotateCcw, Send } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Check as Consent, Label, Textarea } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

type Settled = { state: 'done'; text: string } | { state: 'refused'; error: string };

export function AskPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [question, setQuestion] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [answer, setAnswer] = useState<AssistantAnswer | null>(null);
  const [proposals, setProposals] = useState<AssistantProposal[]>([]);
  const [settled, setSettled] = useState<Record<string, Settled>>({});
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const revision = useRef(0);

  function changeQuestion(value: string) {
    if (confirming !== null) return;
    revision.current += 1;
    setQuestion(value);
    setConfirmed(false);
    setError(null);
    setAnswer(null);
    setProposals([]);
    setSettled({});
  }

  async function ask() {
    if (confirming !== null) return;
    const asked = revision.current;
    setConfirmed(false);
    setPending(true);
    setError(null);
    setAnswer(null);
    setProposals([]);
    setSettled({});
    try {
      const result = await api.post<AssistantAnswer>('/ask-panel/ask', {
        question,
        confirmed: true,
      });
      if (revision.current !== asked) return;
      if (!result.text) throw new Error(m.assistant_error_empty());
      setAnswer(result);
      setProposals(result.proposals ?? []);
      setReviewing(false);
    } catch (failed) {
      if (revision.current === asked)
        setError(failed instanceof Error ? failed.message : m.assistant_error_answer());
    } finally {
      if (revision.current === asked) setPending(false);
    }
  }

  async function confirmProposal(proposal: AssistantProposal) {
    const asked = revision.current;
    setConfirming(proposal.id);
    setError(null);
    try {
      const outcome = await api.post<AssistantOutcome>('/ask-panel/confirm', {
        proposalId: proposal.id,
        confirmed: true,
      });
      if (revision.current !== asked) return;
      setSettled((all) => ({ ...all, [proposal.id]: { state: 'done', text: outcome.text } }));
    } catch (failed) {
      if (revision.current !== asked) return;
      const said = failed instanceof Error ? failed.message : m.assistant_error_confirm();
      setSettled((all) => ({ ...all, [proposal.id]: { state: 'refused', error: said } }));
    } finally {
      setConfirming((current) => (current === proposal.id ? null : current));
    }
  }

  function discard(proposal: AssistantProposal) {
    setProposals((all) => all.filter((one) => one.id !== proposal.id));
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={m.assistant_panel_title()}
      hint={m.assistant_text_consent()}
      footer={
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (reviewing && confirmed) void ask();
          }}
          className="flex items-center justify-between gap-2"
        >
          <Button type="button" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          {reviewing ? (
            <>
              <Button type="button" onClick={() => setReviewing(false)}>
                {m.common_button_back()}
              </Button>
              <Button
                variant="primary"
                type="submit"
                icon={<Send className="size-3.5" />}
                disabled={!confirmed || pending || confirming !== null || !question.trim()}
              >
                {m.assistant_button_ask()}
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              type="button"
              disabled={!question.trim() || confirming !== null}
              onClick={() => setReviewing(true)}
            >
              {m.assistant_button_review()}
            </Button>
          )}
        </form>
      }
    >
      <div className="space-y-3">
        <Label htmlFor="assistant-question">{m.assistant_field_question()}</Label>
        <Textarea
          id="assistant-question"
          data-autofocus
          value={question}
          onChange={(event) => changeQuestion(event.target.value)}
          placeholder={m.assistant_nav_ask()}
          maxLength={assistantProtocol.questionMost}
          rows={3}
          disabled={pending || confirming !== null}
          className="max-h-40"
        />
        <p className="text-label text-muted-foreground">{m.assistant_text_privacy()}</p>
        {reviewing ? (
          <div className="space-y-3 rounded-md border border-border bg-muted/40 p-3">
            <p className="text-label text-muted-foreground">{m.assistant_text_consent()}</p>
            <Consent
              checked={confirmed}
              label={m.assistant_field_confirm()}
              onChange={setConfirmed}
            />
          </div>
        ) : null}
        {pending ? (
          <div className="text-label text-muted-foreground">
            {m.assistant_text_pending()} <RotateCcw className="inline size-3.5 animate-spin" />
          </div>
        ) : null}
        <Problem error={error} />
        {answer ? (
          <section
            aria-live="polite"
            className="space-y-2 rounded-md border border-border bg-muted p-3"
          >
            <h3 className="text-label text-muted-foreground">
              {m.assistant_text_model({ model: answer.model })}
            </h3>
            <p
              data-testid="assistant-answer"
              className="max-h-72 overflow-y-auto text-body whitespace-pre-wrap"
            >
              {answer.text}
            </p>
          </section>
        ) : null}
        {proposals.length ? (
          <section className="space-y-2" aria-label={m.assistant_term_proposal()}>
            <h3 className="text-label text-muted-foreground">{m.assistant_term_proposal()}</h3>
            <p className="text-label text-muted-foreground">{m.assistant_text_proposal_hint()}</p>
            {proposals.map((proposal) => {
              const outcome = settled[proposal.id];
              const busy = confirming === proposal.id;
              return (
                <article
                  key={proposal.id}
                  className="space-y-2 rounded-md border border-border bg-card p-3"
                >
                  <h4 className="text-body font-medium">{proposal.title}</h4>
                  <p className="text-body wrap-anywhere">{proposal.summary}</p>
                  {proposal.targets.length ? (
                    <ul className="space-y-1 text-label text-muted-foreground">
                      {proposal.targets.map((target) => (
                        <li key={`${target.kind}:${target.id}`}>
                          {m.assistant_text_proposal_target({
                            kind: target.kind,
                            name: target.name || target.id,
                          })}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {outcome?.state === 'done' ? (
                    <p role="status" className="flex items-start gap-2 text-body text-success">
                      <Check className="mt-0.5 size-3.5 shrink-0" />
                      <span className="wrap-anywhere">{outcome.text}</span>
                    </p>
                  ) : outcome?.state === 'refused' ? (
                    <p role="alert" className="flex items-start gap-2 text-body text-danger">
                      <CircleX className="mt-0.5 size-3.5 shrink-0" />
                      <span className="wrap-anywhere">{outcome.error}</span>
                    </p>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="primary"
                        type="button"
                        icon={<Send className="size-3.5" />}
                        disabled={confirming !== null || pending}
                        onClick={() => void confirmProposal(proposal)}
                      >
                        {m.assistant_button_confirm()}
                      </Button>
                      <Button
                        type="button"
                        disabled={confirming !== null || pending}
                        onClick={() => discard(proposal)}
                      >
                        {m.common_button_discard()}
                      </Button>
                      {busy ? (
                        <span className="text-label text-muted-foreground">
                          {m.assistant_text_confirming()}
                        </span>
                      ) : null}
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        ) : null}
      </div>
    </Modal>
  );
}
