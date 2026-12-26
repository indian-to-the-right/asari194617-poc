import { describe, expect, it, vi } from 'vitest';

import { createDirections } from './directions';

describe('directions on a spot detail', () => {
  it('counts the rendered detail once even if the effect fires repeatedly', () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const detail = createDirections(send);
    expect(send).not.toHaveBeenCalled();
    detail.view();
    detail.view();
    expect(send.mock.calls).toEqual([['detail_view']]);
    createDirections(send).view();
    expect(send.mock.calls).toEqual([['detail_view'], ['detail_view']]);
  });

  it('counts the first press once and distinguishes a failed handoff from a successful retry', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const openURL = vi
      .fn()
      .mockRejectedValueOnce(new Error('no map'))
      .mockResolvedValue(undefined);
    const detail = createDirections(send);
    detail.view();
    await expect(detail.open(openURL)).rejects.toThrow('no map');
    detail.view();
    await detail.open(openURL);
    expect(openURL).toHaveBeenCalledTimes(2);
    expect(send.mock.calls).toEqual([
      ['detail_view'],
      ['directions_first'],
      ['directions_failure'],
      ['directions_repeat'],
      ['directions_success'],
    ]);
  });

  it('reserves the first press before another call can complete', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const detail = createDirections(send);
    await Promise.all([
      detail.open(async () => {}),
      detail.open(async () => {}),
    ]);
    expect(send.mock.calls).toEqual([
      ['detail_view'],
      ['directions_first'],
      ['directions_repeat'],
      ['directions_success'],
      ['directions_success'],
    ]);
  });

  it('never waits for reporting and preserves the result when reporting fails', async () => {
    const send = vi
      .fn()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockImplementationOnce(() => {
        throw new Error('unavailable');
      })
      .mockRejectedValue(new Error('offline'));
    const openURL = vi.fn().mockResolvedValue(undefined);
    const detail = createDirections(send);
    detail.view();
    await expect(detail.open(openURL)).resolves.toBeUndefined();
    expect(openURL).toHaveBeenCalledOnce();
  });
});
