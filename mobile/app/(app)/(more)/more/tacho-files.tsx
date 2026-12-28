// Tachograph files kept by the install, gated so a direct link without tacho.read explains why.
import { RequireAction } from '@/flows/access';
import { TachoFilesList } from '@/tacho/TachoFilesList';

export default function TachoFilesScreen() {
  return (
    <RequireAction action="tacho.read">
      <TachoFilesList />
    </RequireAction>
  );
}
