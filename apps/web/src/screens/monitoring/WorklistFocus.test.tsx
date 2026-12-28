import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import { m } from '@/paraglide/messages.js';
import type { GroupCommandPick } from './GroupCommand';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
vi.stubGlobal('requestAnimationFrame', (run: () => void) => run());
const seen = vi.hoisted(() => ({
  pick: (_: GroupCommandPick) => {},
  close: () => {},
}));
vi.mock('./UnitSections', () => ({
  UnitSections: ({ onCommand }: { onCommand: typeof seen.pick }) => {
    seen.pick = onCommand;
    return null;
  },
}));
vi.mock('./actions/GroupCommandDialog', () => ({
  GroupCommandDialog: ({ onClose }: { onClose: () => void }) => {
    seen.close = onClose;
    return null;
  },
}));
vi.mock('@/components/ui/panel', () => ({
  Panel: ({ actions, children }: { actions: React.ReactNode; children: React.ReactNode }) => (
    <>
      {actions}
      {children}
    </>
  ),
}));
vi.mock('@/components/ui/scroll', () => ({
  ScrollArea: ({ children }: { children: React.ReactNode }) => children,
}));

import { unit } from '@/mock/fixtures/units';
import { Worklist } from './Worklist';

it('gives focus back to the group button, or to the search when its header is gone', () => {
  const search = vi.fn();
  act(() => {
    create(
      <Worklist
        units={[unit('v1', 'Van 1', 'AB 1', 'moving', {})]}
        chosen={null}
        onPick={() => {}}
      />,
      {
        createNodeMock: (element) =>
          (element.props as Record<string, unknown>)['aria-label'] === m.monitoring_tip_find_unit()
            ? { focus: search }
            : null,
      },
    ) satisfies ReactTestRenderer;
  });
  const closeWith = (isConnected: boolean) => {
    const focus = vi.fn();
    const pick = { group: { id: 'g1', name: 'North' }, template: { id: 't1' } };
    act(() =>
      seen.pick({ ...pick, trigger: { isConnected, focus } } as unknown as GroupCommandPick),
    );
    act(() => seen.close());
    return focus;
  };
  expect(closeWith(true)).toHaveBeenCalledOnce();
  expect(search).not.toHaveBeenCalled();
  expect(closeWith(false)).not.toHaveBeenCalled();
  expect(search).toHaveBeenCalledOnce();
});
