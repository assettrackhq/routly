import { describe, expect, it } from 'vitest';
import type { BoardCounts, Unit } from '@/api';
import { CONSOLE_NAV, consoleCard } from './frame';
import { NAV } from './nav';

// The card only counts them.
const unit = { id: 'u1' } as Unit;
const counts = (action_needed: number) => ({ action_needed, new: 0 }) as BoardCounts;

describe('consoleCard', () => {
  it('shows nothing until the fleet has loaded', () => {
    expect(consoleCard(null, counts(3))).toBeNull();
  });

  it('asks for a first unit before anything else', () => {
    expect(consoleCard([], counts(3))?.to).toBe('/objects/units');
  });

  it('leads to the tasks that need a person', () => {
    expect(consoleCard([unit], counts(2))?.to).toBe('/events');
  });

  it('shows nothing when nothing needs a person', () => {
    expect(consoleCard([unit], counts(0))).toBeNull();
  });
});

it('hands the frame the console’s own links and settings address', () => {
  expect(CONSOLE_NAV.items).toBe(NAV);
  expect(CONSOLE_NAV.settings).toBe('/settings');
  expect(CONSOLE_NAV.screenName('/settings/account')).toBe('Account');
});
