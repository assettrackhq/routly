// One unit's line in the list on Monitoring, found by the button its name is. The unit is under each
// of its groups, and another test may be making one, so this is the first of its lines.
import type { Page } from '@playwright/test';

export const line = (page: Page, name: string) =>
  page
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name, exact: true }) })
    .first();
