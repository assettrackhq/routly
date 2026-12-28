// What the command history says about a command: its name, its properties and its round trip.
import type { UnitCommand } from '@/api/schema';

export const COMMAND_NAME: Record<UnitCommand['name'], string> = {
  'device.message': 'Driver display text',
  'position.request': 'Request position',
  reboot: 'Reboot',
  'config.get': 'Read settings',
  'config.set': 'Change settings',
  'output.set': 'Switch output',
  custom: 'Raw command',
};

export const commandName = (name: UnitCommand['name']): string =>
  (COMMAND_NAME as Record<string, string>)[name] ?? name;

/** The person who sent a command, or the system when nobody did. */
export const askedByText = (askedBy: UnitCommand['askedBy']): string => askedBy ?? 'System';

const propertyValue = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (value === null) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

/** Every property name as it came, including names this app does not know. */
export const propertiesText = (properties: Record<string, unknown>): string =>
  Object.entries(properties)
    .map(([key, value]) => `${key}=${propertyValue(value)}`)
    .join(', ');

export const attemptsText = (attempts: number): string =>
  `${attempts} ${attempts === 1 ? 'try' : 'tries'}`;

export const rttText = (ms: number): string => `${ms} ms`;
