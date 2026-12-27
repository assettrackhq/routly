import { forwardRef, type ReactNode, useImperativeHandle } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackPoint } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { TrackMap } from './track';

type Ease = { center: [number, number]; duration?: number };
const probe = vi.hoisted(() => ({
  eases: [] as Ease[],
  sources: [] as unknown[],
}));

vi.mock('@maplibre/maplibre-react-native', () => ({
  Map: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Camera: forwardRef((_props, ref) => {
    useImperativeHandle(
      ref,
      () => ({
        easeTo: (options: Ease) => probe.eases.push(options),
        fitBounds: () => {},
      }),
      [],
    );
    return <div />;
  }),
  GeoJSONSource: ({ data, children }: { data?: unknown; children?: ReactNode }) => {
    probe.sources.push(data);
    return <div>{children}</div>;
  },
  Layer: () => null,
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: { hairlineWidth: 0.5 },
}));
vi.mock('./style', () => ({ mapStyle: () => ({}) }));
vi.mock('@/ui', () => ({
  Glass: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Icon: () => null,
  Tap: ({ onPress, label }: { onPress?: () => void; label?: string }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock('@/theme', () => ({
  LIFT: {},
  GUTTER: 16,
  SPACE: { md: 12, xl: 16, xxl: 24 },
  TOUCH: 44,
  useTheme: () => ({
    mode: 'light',
    c: { card: '#ffffff', accent: '#007aff', success: '#34c759', danger: '#ff3b30' },
  }),
}));

const P1: TrackPoint = {
  at: '2026-03-29T10:00:00.000Z',
  position: { latitude: 52.5, longitude: 13.4, speed: 37 },
};
const P2: TrackPoint = {
  at: '2026-03-29T10:00:30.000Z',
  position: { latitude: 52.51, longitude: 13.41, speed: 44 },
};
const ends = () =>
  probe.sources
    .filter(
      (
        source,
      ): source is {
        features: Array<{ properties: { colour: string }; geometry: { coordinates: number[] } }>;
      } => typeof source === 'object' && source !== null && 'features' in source,
    )
    .at(-1);

beforeEach(() => {
  probe.eases.length = 0;
  probe.sources.length = 0;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

describe('TrackMap replay cursor and follow', () => {
  it('glides the camera to an exact cursor point while following', async () => {
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(
        <TrackMap points={[P1, P2]} cursor={{ at: P1.at, coordinate: [13.4, 52.5] }} follow />,
      );
    });
    expect(probe.eases).toEqual([{ center: [13.4, 52.5], duration: LIMITS.replayFollowMs }]);
    const accent = ends()?.features.filter((feature) => feature.properties.colour === '#007aff');
    expect(accent).toEqual([
      {
        type: 'Feature',
        properties: { colour: '#007aff' },
        geometry: { type: 'Point', coordinates: [13.4, 52.5] },
      },
    ]);
    await act(async () => screen.unmount());
  });

  it('jumps the camera to the cursor with reduced motion instead of gliding', async () => {
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(
        <TrackMap
          points={[P1, P2]}
          cursor={{ at: P1.at, coordinate: [13.4, 52.5] }}
          follow
          reducedMotion
        />,
      );
    });
    expect(probe.eases).toEqual([{ center: [13.4, 52.5], duration: 0 }]);
    await act(async () => screen.unmount());
  });

  it('does not move the camera or draw a cursor when there is no reading', async () => {
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(<TrackMap points={[P1, P2]} cursor={null} follow />);
    });
    expect(probe.eases).toEqual([]);
    const accent = ends()?.features.filter((feature) => feature.properties.colour === '#007aff');
    expect(accent).toEqual([]);
    await act(async () => screen.unmount());
  });

  it('leaves the camera alone while follow is off', async () => {
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(
        <TrackMap points={[P1, P2]} cursor={{ at: P1.at, coordinate: [13.4, 52.5] }} />,
      );
    });
    expect(probe.eases).toEqual([]);
    await act(async () => screen.unmount());
  });
});
