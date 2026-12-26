import { createElement, type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';

import { Chip } from './controls';
import { SectionTabs } from './SectionTabs';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup: (element: ReactElement) => string;
}>('react-dom/server');

it('exposes the filter state on Web without making action chips toggles', () => {
  const renderChip = (selected?: boolean) =>
    renderToStaticMarkup(
      createElement(Chip, {
        label: 'カフェに寄る',
        selected,
        onPress: vi.fn(),
      }),
    );

  expect(renderChip(false)).toContain('aria-pressed="false"');
  expect(renderChip(true)).toContain('aria-pressed="true"');
  expect(renderChip()).not.toContain('aria-pressed');
});

it('moves the selected state between tabs on Web', () => {
  const tabs = [
    { value: 'list', label: '一覧' },
    { value: 'map', label: '地図' },
  ];
  const renderTabs = (selected: string) =>
    renderToStaticMarkup(
      createElement(SectionTabs, { tabs, selected, onSelect: vi.fn() }),
    ).match(/aria-selected="(?:true|false)"/g);

  expect(renderTabs('list')).toEqual([
    'aria-selected="true"',
    'aria-selected="false"',
  ]);
  expect(renderTabs('map')).toEqual([
    'aria-selected="false"',
    'aria-selected="true"',
  ]);
});
