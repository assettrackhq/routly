// Deleted units need settings.write even for a direct link; a refused role sees why.
import { RequireAction } from '@/flows/access';
import { DeletedUnits } from '@/units/DeletedUnits';

export default function DeletedUnitsScreen() {
  return (
    <RequireAction action="settings.write">
      <DeletedUnits />
    </RequireAction>
  );
}
