import { act, create } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import { SectionHead } from './SectionHead';

const go = vi.hoisted(() => vi.fn());
vi.mock('@/components/nav', () => ({ useGo: () => go }));

const section = { id: 'fleet/A B', name: 'A group', units: [], tasks: 1 };

it('links the task count to the exact group and hides an empty command menu', async () => {
  let page!: ReturnType<typeof create>;
  await act(async () => {
    page = create(<SectionHead section={section} open onToggle={() => {}} disabled={false} />);
  });
  expect(page.root.findAllByProps({ 'aria-label': 'Commands for A group' })).toHaveLength(0);
  await act(async () => {
    page.root.findByProps({ 'aria-label': '1 open task' }).props.onClick();
  });
  expect(go).toHaveBeenCalledWith('/events?groups=fleet%2FA%20B');
  await act(async () => {
    page.update(
      <SectionHead
        section={section}
        open
        onToggle={() => {}}
        disabled={false}
        commands={[{ label: 'Morning reboot', onSelect: () => {} }]}
      />,
    );
  });
  expect(page.root.findAllByProps({ 'aria-label': 'Commands for A group' }).length).toBeGreaterThan(
    0,
  );
  await act(async () => page.unmount());
});
