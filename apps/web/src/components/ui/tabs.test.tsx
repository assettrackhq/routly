import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Segmented } from './tabs';

const OPTIONS = [
  { value: 'list', label: 'List' },
  { value: 'map', label: 'Map' },
] as const;

const button = (html: string, segment: string) =>
  html.match(new RegExp(`<button[^>]*data-segment="${segment}"[^>]*>`))?.[0] ?? '';

it('keeps the default tone neutral', () => {
  const html = renderToStaticMarkup(
    <Segmented value="list" onChange={() => {}} options={[...OPTIONS]} />,
  );
  expect(html).not.toContain('bg-accent');
  expect(html).toContain('rounded-inner');
  expect(html).toContain('bg-raised');
});

it('draws the accent tone', () => {
  const html = renderToStaticMarkup(
    <Segmented value="list" onChange={() => {}} options={[...OPTIONS]} tone="accent" />,
  );
  const pressed = button(html, 'list');
  const unpressed = button(html, 'map');
  expect(pressed).toContain('bg-accent');
  expect(pressed).toContain('text-accent-foreground');
  expect(pressed).toContain('font-medium');
  expect(pressed).toContain('focus-visible:outline-2');
  expect(pressed).toContain('focus-visible:-outline-offset-4');
  expect(pressed).toContain('focus-visible:outline-accent-foreground');
  expect(pressed).not.toContain('shadow-card');
  expect(unpressed).toContain('text-muted-foreground');
  expect(unpressed).toContain('hover:bg-foreground/[0.06]');
  expect(unpressed).toContain('active:bg-foreground/[0.10]');
  expect(unpressed).toContain('focus-visible:outline-2');
  expect(unpressed).toContain('focus-visible:-outline-offset-2');
  expect(unpressed).toContain('focus-visible:outline-ring');
  expect(unpressed).not.toContain('focus-visible:-outline-offset-4');
  expect(unpressed).not.toContain('focus-visible:outline-accent-foreground');
  expect(unpressed).not.toContain('bg-accent');
});
