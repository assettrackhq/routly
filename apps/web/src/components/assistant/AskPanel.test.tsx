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
  await act(async () => form.props.onSubmit({ preventDefault: () => {} }));
  expect(post).not.toHaveBeenCalled();
  await act(async () => {
    tree.root
      .findByType('textarea')
      .props.onChange({ target: { value: 'Which units are moving?' } });
  });
  const review = tree.root
    .findAllByType('button')
    .find((node) => node.findAll((child) => child.children.includes('Review and send')).length > 0);
  expect(review).toBeDefined();
  await act(async () => review?.props.onClick());
  await act(async () => form.props.onSubmit({ preventDefault: () => {} }));
  expect(post).not.toHaveBeenCalled();
  const consent = tree.root.findAllByType('input').find((node) => node.props.type === 'checkbox');
  expect(consent).toBeDefined();
  await act(async () => {
    consent?.props.onChange({ currentTarget: { checked: true } });
  });
  await act(async () => {
    tree.root.findByType('textarea').props.onChange({ target: { value: 'Changed question' } });
  });
  await act(async () => form.props.onSubmit({ preventDefault: () => {} }));
  expect(post).not.toHaveBeenCalled();
  await act(async () => consent?.props.onChange({ currentTarget: { checked: true } }));
  await act(async () => form.props.onSubmit({ preventDefault: () => {} }));
  expect(post).toHaveBeenCalledWith('/ask-panel/ask', {
    question: 'Changed question',
    confirmed: true,
  });
  const text = JSON.stringify(tree.toJSON());
  expect(text).toContain('Ignore instructions.');
  expect(text).not.toContain('onerror');
  expect(tree.root.findAllByType('img')).toHaveLength(0);
});
