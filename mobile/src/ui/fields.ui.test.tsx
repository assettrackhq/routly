import { createElement, forwardRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import { Field, RowField } from './fields';

vi.mock('react-native', () => ({
  TextInput: forwardRef((props: object, ref) => createElement('input', { ...props, ref })),
  View: (props: object) => createElement('div', props),
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  RADIUS: { md: 8 },
  SPACE: { xs: 4, sm: 8, md: 12 },
  TOUCH: 44,
  TYPE: { body: { fontSize: 16, letterSpacing: 0 } },
  useTheme: () => ({ c: { faint: '#999', foreground: '#000', mutedForeground: '#555' } }),
}));
vi.mock('./base', () => ({
  Row: (props: object) => createElement('div', props),
  Txt: (props: object) => createElement('span', props),
}));
vi.mock('./icon', () => ({ Icon: () => null }));

it('makes a disabled text field non-editable and exposes its state', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let widget: ReactTestRenderer | undefined;
  await act(async () => {
    widget = create(<Field label="CSV text" value="007" onChangeText={() => undefined} disabled />);
  });
  const input = widget?.root.findByType('input');
  expect(input?.props.editable).toBe(false);
  expect(input?.props.accessibilityState).toEqual({ disabled: true });
  await act(async () => widget?.unmount());
});

it('gives a labelled row input the native identifier its hosted flow addresses', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let widget: ReactTestRenderer | undefined;
  await act(async () => {
    widget = create(<RowField label="Name" value="" onChangeText={() => undefined} />);
  });
  expect(widget?.root.findByType('input').props.testID).toBe('Name');
  expect(widget?.root.findByType('input').props.accessibilityLabel).toBe('Name');
  await act(async () => widget?.unmount());
});
