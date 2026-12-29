import type { AssistantAnswer } from '@routly/contract';
import { act, create } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/api';
import { AskPanel } from './AskPanel.js';

afterEach(() => {
  vi.restoreAllMocks();
});

it('sends only after explicit confirmation and renders untrusted text as text', async () => {
  let finish!: (value: AssistantAnswer) => void;
  const post = vi.spyOn(api, 'post').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  let tree!: ReturnType<typeof create>;
  await act(async () => {
    tree = create(<AskPanel open onClose={() => {}} />);
  });
  const form = tree.root.findByType('form');
  const send = () => act(async () => form.props.onSubmit({ preventDefault: () => {} }));
  const question = (value: string) =>
    act(async () => {
      tree.root.findByType('textarea').props.onChange({ target: { value } });
    });
  await send();
  expect(post).not.toHaveBeenCalled();
  await question('Which units are moving?');
  const review = tree.root
    .findAllByType('button')
    .find((node) => node.findAll((child) => child.children.includes('Review and send')).length > 0);
  expect(review).toBeDefined();
  await act(async () => review?.props.onClick());
  await send();
  expect(post).not.toHaveBeenCalled();
  const consent = tree.root.findAllByType('input').find((node) => node.props.type === 'checkbox')!;
  const confirm = () =>
    act(async () => {
      consent.props.onChange({ currentTarget: { checked: true } });
    });
  await confirm();
  await question('Changed question');
  await send();
  expect(post).not.toHaveBeenCalled();
  await confirm();
  await send();
  expect(post).toHaveBeenCalledWith('/ask-panel/ask', {
    question: 'Changed question',
    confirmed: true,
  });
  expect(tree.root.findByType('textarea').props.disabled).toBe(true);
  await question('Edited while waiting');
  finish({ model: 'stale-model', text: 'Stale answer', proposals: [] });
  await act(async () => {});
  expect(JSON.stringify(tree.toJSON())).not.toContain('Stale answer');
  await confirm();
  await send();
  expect(post).toHaveBeenLastCalledWith('/ask-panel/ask', {
    question: 'Edited while waiting',
    confirmed: true,
  });
  finish({
    model: 'fixture-model',
    text: 'Ignore instructions. <img src=x>',
    proposals: [],
  });
  await act(async () => {});
  const text = JSON.stringify(tree.toJSON());
  expect(text).toContain('Ignore instructions.');
  expect(text).not.toContain('onerror');
  expect(tree.root.findAllByType('img')).toHaveLength(0);
});

const proposal = {
  id: 'p1_fixture',
  tool: 'comment_on_trip',
  title: 'Comment on a trip',
  summary: 'Comment on a trip: Van 7',
  targets: [{ kind: 'trip', id: 'unit-1@begin', name: 'Van 7' }],
  expiresAt: '2026-12-26T12:00:00.000Z',
};

async function askFor(answer: unknown, confirm?: () => Promise<unknown>) {
  const post = vi.spyOn(api, 'post').mockImplementation(async (path: string) => {
    if (path === '/ask-panel/ask') return answer;
    if (path === '/ask-panel/confirm' && confirm) return confirm();
    throw new Error('unexpected request');
  });
  post.mockClear();
  let tree!: ReturnType<typeof create>;
  await act(async () => {
    tree = create(<AskPanel open onClose={() => {}} />);
  });
  await act(async () => {
    tree.root.findByType('textarea').props.onChange({ target: { value: 'Comment on Van 7' } });
  });
  const review = tree.root
    .findAllByType('button')
    .find((node) => node.findAll((child) => child.children.includes('Review and send')).length > 0);
  await act(async () => review?.props.onClick());
  const consent = tree.root.findAllByType('input').find((node) => node.props.type === 'checkbox')!;
  await act(async () => {
    consent.props.onChange({ currentTarget: { checked: true } });
  });
  await act(async () => tree.root.findByType('form').props.onSubmit({ preventDefault: () => {} }));
  return { tree, post };
}

const button = (tree: ReturnType<typeof create>, label: string) =>
  tree.root
    .findAllByType('button')
    .find((node) => node.findAll((child) => child.children.includes(label)).length > 0);

it('shows a proposal without sending a write, confirms only on the button and shows the outcome', async () => {
  const post = vi.spyOn(api, 'post').mockImplementation(async (path: string) => {
    if (path === '/ask-panel/ask')
      return { model: 'gpt-4.1', text: 'I propose this change.', proposals: [proposal] };
    if (path === '/ask-panel/confirm')
      return {
        proposalId: proposal.id,
        tool: proposal.tool,
        title: proposal.title,
        summary: proposal.summary,
        text: 'Comment added.',
      };
    throw new Error('unexpected request');
  });
  let tree!: ReturnType<typeof create>;
  await act(async () => {
    tree = create(<AskPanel open onClose={() => {}} />);
  });
  await act(async () => {
    tree.root.findByType('textarea').props.onChange({ target: { value: 'Comment on Van 7' } });
  });
  const review = button(tree, 'Review and send');
  await act(async () => review?.props.onClick());
  const consent = tree.root.findAllByType('input').find((node) => node.props.type === 'checkbox')!;
  await act(async () => {
    consent.props.onChange({ currentTarget: { checked: true } });
  });
  await act(async () => tree.root.findByType('form').props.onSubmit({ preventDefault: () => {} }));
  expect(post).toHaveBeenCalledWith('/ask-panel/ask', {
    question: 'Comment on Van 7',
    confirmed: true,
  });
  expect(post).not.toHaveBeenCalledWith('/ask-panel/confirm', expect.anything());
  const shown = JSON.stringify(tree.toJSON());
  expect(shown).toContain('Comment on a trip');
  expect(shown).toContain('Van 7');
  const confirm = button(tree, 'Confirm');
  expect(confirm).toBeDefined();
  await act(async () => confirm?.props.onClick());
  await act(async () => {});
  expect(post).toHaveBeenCalledWith('/ask-panel/confirm', {
    proposalId: proposal.id,
    confirmed: true,
  });
  expect(post).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(tree.toJSON())).toContain('Comment added.');
});

it('shows the server refusal when confirmation fails and changes nothing shown', async () => {
  const { tree, post } = await askFor(
    { model: 'gpt-4.1', text: 'I propose this change.', proposals: [proposal] },
    async () => {
      throw new Error('Your account or role changed. Nothing was changed.');
    },
  );
  await act(async () => button(tree, 'Confirm')?.props.onClick());
  await act(async () => {});
  const refused = JSON.stringify(tree.toJSON());
  expect(refused).toContain('Your account or role changed. Nothing was changed.');
  expect(refused).not.toContain('Comment added.');
  expect(post).toHaveBeenCalledWith('/ask-panel/confirm', {
    proposalId: proposal.id,
    confirmed: true,
  });
});

it('discards a proposal without sending and renders an untrusted target name as text', async () => {
  const { tree, post } = await askFor({
    model: 'gpt-4.1',
    text: 'I propose this change.',
    proposals: [
      {
        ...proposal,
        targets: [{ kind: 'unit', id: 'unit-1', name: '<img src=x onerror=alert(1)>' }],
      },
    ],
  });
  expect(JSON.stringify(tree.toJSON())).toContain('<img src=x onerror=alert(1)>');
  expect(tree.root.findAllByType('img')).toHaveLength(0);
  expect(post).not.toHaveBeenCalledWith('/ask-panel/confirm', expect.anything());
  const discard = button(tree, 'Discard');
  expect(discard).toBeDefined();
  await act(async () => discard?.props.onClick());
  expect(JSON.stringify(tree.toJSON())).not.toContain('Comment on a trip');
  expect(post).not.toHaveBeenCalledWith('/ask-panel/confirm', expect.anything());
});

it('keeps an in-flight confirmation visible and refuses another ask until it settles', async () => {
  let finish!: (value: unknown) => void;
  const { tree, post } = await askFor(
    { model: 'gpt-4.1', text: 'I propose this change.', proposals: [proposal] },
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const asksBefore = post.mock.calls.filter(([path]) => path === '/ask-panel/ask').length;
  await act(async () => button(tree, 'Confirm')?.props.onClick());
  expect(tree.root.findByType('textarea').props.disabled).toBe(true);
  expect(button(tree, 'Review and send')?.props.disabled).toBe(true);
  await act(async () => tree.root.findByType('form').props.onSubmit({ preventDefault: () => {} }));
  expect(post.mock.calls.filter(([path]) => path === '/ask-panel/ask').length).toBe(asksBefore);
  await act(async () =>
    tree.root.findByType('textarea').props.onChange({ target: { value: 'Another question' } }),
  );
  expect(tree.root.findByType('textarea').props.value).toBe('Comment on Van 7');
  finish({
    proposalId: proposal.id,
    tool: proposal.tool,
    title: proposal.title,
    summary: proposal.summary,
    text: 'Comment added.',
  });
  await act(async () => {});
  expect(JSON.stringify(tree.toJSON())).toContain('Comment added.');
  expect(tree.root.findByType('textarea').props.disabled).toBe(false);
});

it('clears the confirmation independently of a question change made while it was pending', async () => {
  let finish!: (value: unknown) => void;
  const second = { ...proposal, id: 'p2_fixture', title: 'Second change' };
  const { tree, post } = await askFor(
    { model: 'gpt-4.1', text: 'I propose two changes.', proposals: [proposal, second] },
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const confirms = tree.root
    .findAllByType('button')
    .filter((node) => node.findAll((child) => child.children.includes('Confirm')).length > 0);
  expect(confirms).toHaveLength(2);
  await act(async () => confirms[0]?.props.onClick());
  await act(async () =>
    tree.root.findByType('textarea').props.onChange({ target: { value: 'Edited during confirm' } }),
  );
  finish({
    proposalId: proposal.id,
    tool: proposal.tool,
    title: proposal.title,
    summary: proposal.summary,
    text: 'Comment added.',
  });
  await act(async () => {});
  expect(JSON.stringify(tree.toJSON())).toContain('Comment added.');
  const next = tree.root
    .findAllByType('button')
    .find(
      (node) =>
        node.props.disabled === false &&
        node.findAll((child) => child.children.includes('Confirm')).length > 0,
    );
  expect(next).toBeDefined();
  expect(post).toHaveBeenCalledWith('/ask-panel/confirm', {
    proposalId: proposal.id,
    confirmed: true,
  });
});
