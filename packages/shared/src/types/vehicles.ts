import { z } from 'zod';
import { type VehicleStatus, VehicleStatuses } from '../telemetry.js';
import { queryBoolean } from './query.js';

// ============================================
// Vehicle Status
// ============================================

// The vocabulary, its labels and its colours live in `../telemetry.ts`, which
// carries no zod dependency — the mobile app imports it directly rather than
// bundling a schema library to colour a dot.
export {
  AssetClasses,
  statusesFor,
  VehicleStatusColors,
  VehicleStatuses,
  vehicleStatusLabel,
} from '../telemetry.js';
export type { VehicleStatus };

export const VehicleStatusSchema = z.enum(VehicleStatuses);

// ============================================
// Vehicle Profile
// ============================================

/** What kind of vehicle a unit is. Independent of its asset class. */
export const VehicleTypes = [
  'CAR',
  'VAN',
  'TRUCK',
  'BUS',
  'TRAILER',
  'MACHINERY',
  'OTHER',
] as const;
export type VehicleType = (typeof VehicleTypes)[number];

/** What a powered unit runs on. An unpowered unit has none. */
export const FuelTypes = ['PETROL', 'DIESEL', 'LPG', 'CNG', 'ELECTRIC', 'HYBRID', 'OTHER'] as const;
export type FuelType = (typeof FuelTypes)[number];

// ============================================
// Vehicle Query Parameters
// ============================================

export const VehiclesQueryParamsSchema = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  search: z.string().optional(),
  groupId: z.string().uuid().optional(),
  driverId: z.string().uuid().optional(),
  isActive: queryBoolean.optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(), // YYYY-MM-DD (single day)
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(), // YYYY-MM-DD (range start)
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(), // YYYY-MM-DD (range end, inclusive)
  status: VehicleStatusSchema.optional(),
  sort: z
    .enum(['name', 'status', 'lastSeen', 'speed', 'trips', 'distance', 'driver', 'driverSince'])
    .optional(),
  dir: z.enum(['asc', 'desc']).optional(),
});

// Input type (before defaults applied)
export type VehiclesQueryParamsInput = {
  page?: number;
  limit?: number;
  search?: string;
  groupId?: string;
  driverId?: string;
  isActive?: boolean;
  date?: string;
  from?: string;
  to?: string;
  status?: VehicleStatus;
  /** An active state's slug: a system state or a configured event type. */
  state?: string;
  /** Server-side row order. Every column the list can be ordered by. */
  sort?: 'name' | 'status' | 'lastSeen' | 'speed' | 'trips' | 'distance' | 'driver' | 'driverSince';
  dir?: 'asc' | 'desc';
};

export type VehiclesQueryParams = z.infer<typeof VehiclesQueryParamsSchema>;
