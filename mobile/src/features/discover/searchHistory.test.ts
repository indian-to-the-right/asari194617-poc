import { expect, test, vi } from 'vitest';

import {
  cleanSearchTerm,
  createSearchHistory,
  MAX_SEARCH_LENGTH,
  searchTermKey,
  type HistoryDeletion,
} from './searchHistory';

function setup(stored: string | null = null) {
  const read = vi.fn(async () => stored);
  const write = vi.fn(async (data: string) => {
    stored = data;
  });
  return { history: createSearchHistory({ read, write }), read, write };
}

test('normalizes equivalent keys while keeping labels readable and bounded', () => {
  expect(searchTermKey(' Ｇｏｏｇｌｅ\tＭＡＰ ')).toBe('google map');
  expect(cleanSearchTerm('   角田浜\n\n灯台  ')).toBe('角田浜 灯台');
  expect(cleanSearchTerm('海'.repeat(125))).toHaveLength(MAX_SEARCH_LENGTH);
});

test('restores local history and saves explicit searches with newer equivalents first', async () => {
  const { history, read, write } = setup('["温泉","Café","角田浜"]');
  const changed = vi.fn();
  const unsubscribe = history.subscribe(changed);

  expect(history.getServerSnapshot()).toEqual([]);
  await history.dispatch({ type: 'remember', query: ' Ｃａｆｅ́ ' });
  expect(read).toHaveBeenCalledOnce();
  expect(history.getSnapshot()).toEqual(['Ｃａｆｅ́', '温泉', '角田浜']);
  expect(write).toHaveBeenLastCalledWith('["Ｃａｆｅ́","温泉","角田浜"]');
  expect(changed).toHaveBeenCalledTimes(2);

  unsubscribe();
  await history.dispatch({ type: 'remember', query: '温泉' });
  expect(changed).toHaveBeenCalledTimes(2);
});

test('caps history, ignores empty submissions, and persists individual and bulk removal', async () => {
  const { history, write } = setup('["道の駅","温泉","海","角田浜","新潟市"]');

  await history.dispatch({ type: 'remember', query: '  ' });
  expect(write).not.toHaveBeenCalled();

  await history.dispatch({ type: 'remember', query: '弥彦山' });
  expect(history.getSnapshot()).toEqual([
    '弥彦山',
    '道の駅',
    '温泉',
    '海',
    '角田浜',
  ]);
  await history.dispatch({ type: 'remove', query: '  海 ' });
  expect(write).toHaveBeenLastCalledWith('["弥彦山","道の駅","温泉","角田浜"]');

  await history.dispatch({ type: 'clear' });
  expect(history.getSnapshot()).toEqual([]);
  expect(write).toHaveBeenLastCalledWith('[]');
});

test('serializes read and writes when a search and removal happen together', async () => {
  const { history, write } = setup('["道の駅"]');
  await Promise.all([
    history.dispatch({ type: 'remember', query: '新潟市' }),
    history.dispatch({ type: 'remove', query: '道の駅' }),
    history.dispatch({ type: 'remember', query: '海' }),
  ]);

  expect(write.mock.calls).toEqual([
    ['["新潟市","道の駅"]'],
    ['["新潟市"]'],
    ['["海","新潟市"]'],
  ]);
  expect(history.getSnapshot()).toEqual(['海', '新潟市']);
});

test.each<{ action: HistoryDeletion; remaining: string[] }>([
  { action: { type: 'remove', query: '海' }, remaining: ['温泉'] },
  { action: { type: 'clear' }, remaining: [] },
])(
  'reports $action.type failure and preserves the entry until retry succeeds',
  async ({ action, remaining }) => {
    const { history, read, write } = setup('["温泉","海"]');
    await history.load();
    const changed = vi.fn();
    history.subscribe(changed);
    write.mockRejectedValueOnce(new Error('unavailable'));

    await expect(history.dispatch(action)).resolves.toBe(false);
    expect(history.getSnapshot()).toEqual(['温泉', '海']);
    expect(changed).not.toHaveBeenCalled();
    expect(await read()).toBe('["温泉","海"]');

    await expect(history.dispatch(action)).resolves.toBe(true);
    expect(history.getSnapshot()).toEqual(remaining);
    expect(changed).toHaveBeenCalledOnce();

    const restarted = createSearchHistory({ read, write });
    await restarted.load();
    expect(restarted.getSnapshot()).toEqual(remaining);
  },
);

test('does not publish a deletion while the write is pending', async () => {
  const { history, write } = setup('["温泉"]');
  await history.load();
  const saving = Promise.withResolvers<void>();
  write.mockReturnValueOnce(saving.promise);
  const removing = history.dispatch({ type: 'clear' });
  await Promise.resolve();
  expect(write).toHaveBeenCalledWith('[]');
  expect(history.getSnapshot()).toEqual(['温泉']);

  saving.resolve();
  await expect(removing).resolves.toBe(true);
  expect(history.getSnapshot()).toEqual([]);
});

test.each([
  ['malformed JSON', '\u007b'],
  ['a non-array', '{"query":"温泉"}'],
  ['an oversized value', 'a'.repeat(2_049)],
])('recovers from %s in storage', async (_description, data) => {
  const { history } = setup(data);
  await history.load();
  expect(history.getSnapshot()).toEqual([]);
  await history.dispatch({ type: 'remember', query: '温泉' });
  expect(history.getSnapshot()).toEqual(['温泉']);
});

test('deduplicates and skips unsupported values when restoring stored history', async () => {
  const { history } = setup('["温泉",null,"宮沢"," 温泉 ",false," "]');
  await history.load();
  expect(history.getSnapshot()).toEqual(['温泉', '宮沢']);
});

test('keeps history usable in memory with unavailable device storage', async () => {
  const unavailable = new Error('unavailable');
  const history = createSearchHistory({
    read: vi.fn().mockRejectedValue(unavailable),
    write: vi.fn().mockRejectedValue(unavailable),
  });
  await expect(
    history.dispatch({ type: 'remember', query: '海' }),
  ).resolves.toBe(false);
  expect(history.getSnapshot()).toEqual(['海']);
  await expect(history.dispatch({ type: 'clear' })).resolves.toBe(false);
  expect(history.getSnapshot()).toEqual(['海']);
});
