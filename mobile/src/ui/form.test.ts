import { createElement, Fragment, type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';

import { TextField } from './form';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup: (element: ReactElement) => string;
}>('react-dom/server');

function renderFields(usernameError?: string) {
  return renderToStaticMarkup(
    createElement(
      Fragment,
      null,
      createElement(TextField, { label: 'ユーザー名', error: usernameError }),
      createElement(TextField, { label: '表示名', error: '表示名が必要です' }),
    ),
  );
}

it('links each invalid Web input to its own error message', () => {
  const html = renderFields('ユーザー名が必要です');
  const inputs = html.match(/<input[^>]*>/g) ?? [];
  expect(inputs).toHaveLength(2);
  const ids = inputs.map((input) => {
    expect(input).toContain('aria-invalid="true"');
    return input.match(/aria-describedby="([^"]+)"/)?.[1];
  });
  expect(ids[0]).not.toBe(ids[1]);
  expect(html).toContain(`id="${ids[0]}">ユーザー名が必要です`);
  expect(html).toContain(`id="${ids[1]}">表示名が必要です`);
});

it('clears the corrected field without losing the other error', () => {
  const html = renderFields();
  const [username, displayName] = html.match(/<input[^>]*>/g) ?? [];
  expect(username).not.toMatch(/aria-invalid|aria-describedby/);
  expect(displayName).toContain('aria-invalid="true"');
  expect(displayName).toContain('aria-describedby');
  expect(html.match(/role="alert"/g)).toHaveLength(1);
});
