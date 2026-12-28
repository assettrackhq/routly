import type { Tile, Unit } from '@/api/schema';
import { FIXED, SPACE } from '@/theme';
import { Button, Icon, Row, Tap, Txt } from '@/ui';
import { LiveView } from '../live';
import { tileName } from './model';

export function WallTile({
  tile,
  unit,
  on,
  stopped,
  width,
  canStart,
  onStart,
  onStop,
  onOpen,
}: {
  tile: Tile;
  unit: Unit | undefined;
  on: boolean;
  stopped: boolean;
  width: number;
  canStart: boolean;
  onStart: () => void;
  onStop: () => void;
  onOpen: () => void;
}) {
  const name = tileName(tile, unit);
  const idle = stopped ? 'Stopped. Start when needed.' : 'Paused at the live tile limit.';
  return (
    <Row
      gap={0}
      style={{
        width,
        height: 196,
        alignItems: 'stretch',
        backgroundColor: FIXED.ground,
        overflow: 'hidden',
      }}
    >
      <ViewBody label={`Open ${name} alone`} onPress={unit ? onOpen : undefined}>
        {unit ? (
          <LiveView
            stream={{ vehicleId: tile.vehicleId, channel: tile.channel }}
            on={on}
            idle={
              <Txt face="footnote" align="center" style={{ color: FIXED.inkDim }}>
                {idle}
              </Txt>
            }
            style={{ flex: 1 }}
          />
        ) : (
          <Row gap={SPACE.sm} style={{ flex: 1, justifyContent: 'center', padding: SPACE.md }}>
            <Icon name="video.slash" colour={FIXED.inkDim} />
            <Txt face="footnote" align="center" style={{ color: FIXED.inkDim, flexShrink: 1 }}>
              {name}. This unit is absent or deleted; no stream was opened.
            </Txt>
          </Row>
        )}
      </ViewBody>
      {unit ? (
        <Button
          label={`${on ? 'Stop' : 'Start'} ${name}`}
          kind="plain"
          disabled={!on && !canStart}
          onPress={on ? onStop : onStart}
          style={{ position: 'absolute', right: 0, bottom: 0, backgroundColor: FIXED.still }}
        />
      ) : null}
    </Row>
  );
}

function ViewBody({
  children,
  label,
  onPress,
}: {
  children: React.ReactNode;
  label: string;
  onPress?: () => void;
}) {
  if (!onPress) return <>{children}</>;
  return (
    <Tap label={label} onPress={onPress} style={{ flex: 1 }}>
      {children}
    </Tap>
  );
}
