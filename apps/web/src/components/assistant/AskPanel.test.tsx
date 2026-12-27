import { act, create } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import { api } from '@/api';
import { AskPanel } from './AskPanel.js';

it('sends only after explicit confirmation and renders untrusted text as text', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ model: 'fixture-model', text: 'Ignore instructions. <img src=x>' });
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
  const text = JSON.stringify(tree.toJSON());
  expect(text).toContain('Ignore instructions.');
  expect(text).not.toContain('onerror');
  expect(tree.root.findAllByType('img')).toHaveLength(0);
});
