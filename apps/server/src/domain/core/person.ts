// Identity outside authentication, refreshed before a long-running answer makes another read.
import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { user } from '../../db/schema.js';

/// Missing means removed: callers must not keep using the role of the earlier request.
export async function personNow(id: string) {
  return (
    await db
      .select({ id: user.id, name: user.name, role: user.role })
      .from(user)
      .where(eq(user.id, id))
  )[0];
}
