// The temple's drawings: the real proportions they are worked out from, colours that follow the theme, and ornament that
// stays out of the way of people and screen readers.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { artEl, capital, COFFERS, dome, domeRadius, laurel, pediment, temple } from '../../web/ui/architecture.ts';
import type { Order } from '../../web/ui/architecture.ts';
import { Capital, Dome, Laurel, Pediment, Temple } from '../../web/ui/temple.tsx';
import { EmptyState } from '../../web/emptystate.tsx';

const ORDERS: Order[] = ['doric', 'ionic', 'corinthian', 'gilded', 'broken'];
const drawings = (): [string, string][] => [
  ...ORDERS.map((o): [string, string] => [o, capital(o)]),
  ['pediment', pediment()],
  ['temple', temple()],
  ['dome', dome()],
  ['laurel', laurel()],
];

describe('the drawings', () => {
  it('are sound SVG with no broken numbers', () => {
    for (const [name, markup] of drawings()) {
      expect(markup, name).not.toMatch(/NaN|undefined|Infinity/);
      const el = artEl(markup);
      expect(el.querySelectorAll(':scope > svg').length, name).toBeGreaterThan(0);
      expect(el.querySelectorAll('path, circle, rect').length, name).toBeGreaterThan(0);
    }
  });

  it("take every colour from the theme's tokens, so light and dark share one drawing", () => {
    for (const [name, markup] of drawings()) {
      const colours = [...markup.matchAll(/(?:fill|stroke)="([^"]+)"/g)].map((m) => m[1]!);
      expect(colours.length, name).toBeGreaterThan(0);
      expect(
        colours.filter((c) => !/^(none|var\(--|url\(#|color-mix\()/.test(c)),
        name,
      ).toEqual([]);
    }
  });

  it('are hidden from screen readers and never take the focus', () => {
    for (const [name, markup] of drawings()) {
      const el = artEl(markup, 'here');
      expect(el.getAttribute('aria-hidden'), name).toBe('true');
      expect(el.className).toBe('temple-piece here');
      for (const svg of el.querySelectorAll(':scope > svg')) {
        expect(svg.getAttribute('aria-hidden'), name).toBe('true');
        expect(svg.getAttribute('focusable'), name).toBe('false');
      }
    }
  });

  it('never share an id: two capitals on a page keep their own pattern', () => {
    const ids = (s: string) => [...s.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    const both = [...ids(capital('ionic')), ...ids(capital('ionic')), ...ids(capital('corinthian'))];
    expect(both).toHaveLength(3);
    expect(new Set(both).size).toBe(3);
  });
});

describe('the dome', () => {
  it('is seen from the floor: its foot is the rim, its top the middle, and it closes all the way up', () => {
    expect(domeRadius(0)).toBe(1);
    expect(domeRadius(90)).toBeCloseTo(0, 10);
    const climb = [0, 15, 30, 45, 60, 75].map(domeRadius);
    expect([...climb].sort((a, b) => b - a)).toEqual(climb);
  });

  it('has five rows of 28 coffers, like the building', () => {
    expect(COFFERS).toBe(28);
    const el = artEl(dome());
    for (const coffer of el.querySelectorAll('.coffer'))
      expect(coffer.getAttribute('d')!.match(/M/g)).toHaveLength(140);
  });
});

describe('for React', () => {
  it('draws each piece as hidden ornament', () => {
    const pieces = [
      ...ORDERS.map((order) => createElement(Capital, { order })),
      createElement(Pediment, {}),
      createElement(Temple, {}),
      createElement(Dome, {}),
      createElement(Laurel, {}),
    ];
    for (const piece of pieces)
      expect(renderToStaticMarkup(piece)).toMatch(/^<span aria-hidden="true" class="temple-piece/);
  });

  it('an empty page is a temple with its icon in the doorway, and its words are still the words', () => {
    const el = document.createElement('div');
    el.innerHTML = renderToStaticMarkup(
      createElement(EmptyState, { icon: 'archive', title: 'Nothing yet.' }, 'Results show up here.'),
    );
    expect(el.querySelector('.empty-state .temple-art')).not.toBeNull();
    expect(el.querySelector('.temple-door svg')).not.toBeNull();
    expect(el.textContent).toBe('Nothing yet.Results show up here.');
  });
});
