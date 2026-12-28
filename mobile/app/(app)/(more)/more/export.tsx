// Tachograph evidence export, gated so a direct link without tacho.export explains the refusal.
import { RequireAction } from '@/flows/access';
import { TachoExport } from '@/tacho/TachoExport';

export default function TachoExportScreen() {
  return (
    <RequireAction action="tacho.export">
      <TachoExport />
    </RequireAction>
  );
}
