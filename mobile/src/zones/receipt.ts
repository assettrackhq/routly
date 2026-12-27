// The accepted response crosses native routes in memory, not as serialized polygon URL parameters.
import { useEffect, useState } from 'react';
import type { Zone } from '@/api/schema';

const receipts = new Map<string, Zone>();

export function saveZoneReceipt(zone: Zone): void {
  receipts.set(zone.id, zone);
}

/** The destination claims the exact accepted version once; cold links have no fabricated receipt. */
export function useZoneReceipt(id: string, updatedAt: string | undefined): Zone | null {
  const [receipt, setReceipt] = useState<Zone | null>(null);
  useEffect(() => {
    const accepted = receipts.get(id);
    if (!updatedAt || accepted?.updatedAt !== updatedAt) return;
    receipts.delete(id);
    setReceipt(accepted);
  }, [id, updatedAt]);
  return receipt;
}
