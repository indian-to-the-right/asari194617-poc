import type { DirectionEvent } from '@/api';

// One instance belongs to one successfully rendered spot detail.
// The callback owns the URL so the reporter never sees the destination.
export function createDirections(
  send: (event: DirectionEvent) => Promise<void>,
) {
  let viewed = false;
  let pressed = false;

  async function report(event: DirectionEvent) {
    try {
      await send(event);
    } catch {
      // No retries or local action history. Opening the map must work offline.
    }
  }

  function view() {
    if (viewed) return;
    viewed = true;
    void report('detail_view');
  }

  async function open(openURL: () => Promise<unknown>) {
    view();
    const first = !pressed;
    pressed = true;
    void report(first ? 'directions_first' : 'directions_repeat');
    try {
      await openURL();
    } catch (error) {
      void report('directions_failure');
      throw error;
    }
    void report('directions_success');
  }

  return { view, open };
}
