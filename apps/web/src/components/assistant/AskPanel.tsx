// One question, one explicit confirmation, one answer. There is no action executor.
import type { AssistantAnswer } from '@routly/contract';
import { assistantProtocol } from '@routly/contract/plain';
import { useState } from 'react';
import { api } from '@/api';
import { RotateCcw, Send } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Check, Label, Textarea } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

export function AskPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [question, setQuestion] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [answer, setAnswer] = useState<AssistantAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);

  function changeQuestion(value: string) {
    setQuestion(value);
    setConfirmed(false);
  }

  async function ask() {
    // Consent belongs to this attempt alone: a new or changed question needs a new checkbox.
    setConfirmed(false);
    setPending(true);
    setError(null);
    setAnswer(null);
    try {
      const result = await api.post<AssistantAnswer>('/ask-panel/ask', {
        question,
        confirmed: true,
      });
      if (!result.text) throw new Error(m.assistant_error_empty());
      setAnswer(result);
      setReviewing(false);
    } catch (failed) {
      setError(failed instanceof Error ? failed.message : m.assistant_error_answer());
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={m.assistant_panel_title()}
      hint={m.assistant_text_read_only()}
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
            <Button type="button" onClick={() => setReviewing(false)}>
              {m.common_button_back()}
            </Button>
          ) : null}
          {reviewing ? (
            <Button
              variant="primary"
              type="submit"
              icon={<Send className="size-3.5" />}
              disabled={!confirmed || pending || !question.trim()}
            >
              {m.assistant_button_ask()}
            </Button>
          ) : (
            <Button
              variant="primary"
              type="button"
              disabled={!question.trim()}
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
          placeholder={m.assistant_field_placeholder()}
          maxLength={assistantProtocol.questionMost}
          rows={3}
          className="max-h-40"
        />
        <p className="text-label text-muted-foreground">{m.assistant_text_privacy()}</p>
        {reviewing ? (
          <div className="space-y-3 rounded-md border border-border bg-muted/40 p-3">
            <p className="text-label text-muted-foreground">{m.assistant_text_consent()}</p>
            <Check
              checked={confirmed}
              label={m.assistant_field_confirm()}
              onChange={setConfirmed}
            />
          </div>
        ) : null}
        {pending ? (
          <p className="text-label text-muted-foreground">
            {m.assistant_text_pending()} <RotateCcw className="inline size-3.5 animate-spin" />
          </p>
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
      </div>
    </Modal>
  );
}
