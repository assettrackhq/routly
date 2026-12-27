import type { CommandTemplate } from '@routly/contract';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';

const { post, refresh } = vi.hoisted(() => ({ post: vi.fn(), refresh: vi.fn() }));
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
vi.stubGlobal('window', {
  addEventListener() {},
  removeEventListener() {},
});
vi.mock('@/api', async (load) => ({
  ...(await load<typeof import('@/api')>()),
  api: { post },
  say: vi.fn(),
  useLoad: () => ({ data: null, error: null }),
}));
vi.mock('@/screens/unit/commands/QueueWarning', () => ({
  QueueWarning: () => null,
  // A server-observed eligible unit still names no waiting command in this question.
  removalsNamed: () => [],
  useQueue: () => ({ queue: { waiting: [], waitingLimit: 1 }, error: null, refresh }),
}));

vi.mock('@/components/ui/field/select', () => ({
  Select: ({ children, ...props }: React.ComponentProps<'select'>) => (
    <select {...props}>{children}</select>
  ),
}));

const template = {
  id: 't1',
  command: 'reboot',
  properties: {},
} as CommandTemplate;
let renderer: ReactTestRenderer;

it('guards a Settings unit run even when its question names nothing', async () => {
  post.mockResolvedValue({ id: 'run1' });
  await act(async () => {
    renderer = create(
      <RunTemplate template={template} revision={4} onClose={vi.fn()} onRun={vi.fn()} />,
    );
  });
  const select = renderer.root.findAllByType('select')[1]!;
  await act(async () => {
    select.props.onChange({ currentTarget: { value: 'u1' } });
  });
  const run = renderer.root.findByProps({ variant: 'primary' });
  expect(run.props.disabled).toBe(false);
  await act(async () => {
    run.props.onClick();
  });
  expect(post).toHaveBeenCalledWith('/commands/templates/t1/run', {
    kind: 'unit',
    unitId: 'u1',
    revision: 4,
    expectedRemovals: [],
  });
  act(() => {
    renderer.unmount();
  });
});

import { RunTemplate } from './run';
