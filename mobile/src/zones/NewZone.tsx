import { ZoneWriteGate } from './AccessGate';
import { ZoneEditor } from './ZoneEditor';

export function NewZone({ canWrite }: { canWrite: boolean }) {
  return <ZoneEditor original={null} canWrite={canWrite} />;
}

export default function NewZoneScreen() {
  return <ZoneWriteGate>{(canWrite) => <NewZone canWrite={canWrite} />}</ZoneWriteGate>;
}
