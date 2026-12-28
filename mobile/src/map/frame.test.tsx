// Frame readiness: the initial fit is issued before the caller is told the map can move.
import { forwardRef, type ReactNode, useImperativeHandle } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Frame } from './frame';

const probe = vi.hoisted(() => ({
  mode: 'light' as 'light' | 'dark',
  calls: [] as string[],
  fits: [] as unknown[],
  eases: [] as Array<{ center?: [number, number]; zoom?: number; duration?: number }>,
  finish: undefined as (() => void) | undefined,
}));

vi.mock('@maplibre/maplibre-react-native', () => ({
  Map: ({
    children,
    onDidFinishLoadingMap,
  }: {
    children?: ReactNode;
    onDidFinishLoadingMap?: () => void;
  }) => {
    probe.finish = onDidFinishLoadingMap;
    return <div>{children}</div>;
  },
  Camera: forwardRef((_props, ref) => {
    useImperativeHandle(
      ref,
      () => ({
        easeTo: (options: { center?: [number, number]; zoom?: number; duration?: number }) => {
          probe.calls.push('ease');
          probe.eases.push(options);
        },
        fitBounds: (bounds: unknown, options: unknown) => {
          probe.calls.push('fit');
          probe.fits.push({ bounds, options });
        },
      }),
      [],
    );
    return <div />;
  }),
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: { hairlineWidth: 0.5 },
}));
vi.mock('./style', () => ({ mapStyle: () => ({}) }));
vi.mock('@/theme', () => ({
  LIFT: {},
  SPACE: { md: 12, xl: 16, xxl: 24 },
  TOUCH: 44,
  useTheme: () => ({ mode: probe.mode, c: { card: '#fff', accent: '#007aff' } }),
}));
vi.mock('@/ui', () => ({
  Glass: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Icon: () => null,
  Tap: ({ children, onPress }: { children?: ReactNode; onPress?: () => void }) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
}));

const seats: [number, number][] = [
  [12, 57.7],
  [12.2, 57.9],
];

beforeEach(() => {
  probe.mode = 'light';
  probe.calls.length = 0;
  probe.fits.length = 0;
  probe.eases.length = 0;
  probe.finish = undefined;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

describe('Frame replacement readiness', () => {
  it('fits before announcing readiness and does so again for a replacement map', async () => {
    const ready = vi.fn(() => probe.calls.push('ready'));
    let widget!: ReactTestRenderer;
    await act(async () => {
      widget = create(<Frame seats={seats} onReady={ready} />);
    });
    expect(probe.calls).toEqual([]);

    await act(async () => probe.finish?.());
    expect(probe.calls).toEqual(['fit', 'ready']);
    expect(probe.fits).toHaveLength(1);
    expect(ready).toHaveBeenCalledOnce();

    probe.calls.length = 0;
    probe.fits.length = 0;
    probe.mode = 'dark';
    await act(async () => {
      widget.update(<Frame seats={seats} onReady={ready} />);
    });
    expect(probe.calls).toEqual([]);

    await act(async () => probe.finish?.());
    expect(probe.calls).toEqual(['fit', 'ready']);
    expect(probe.fits).toHaveLength(1);
    expect(ready).toHaveBeenCalledTimes(2);
    await act(async () => widget.unmount());
  });
});
