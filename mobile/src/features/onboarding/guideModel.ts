export const guideTabs = {
  '/': { label: '投稿', target: 'tab-posts', index: 0 },
  '/discover': { label: '探す', target: 'tab-discover', index: 1 },
  '/saved': { label: '保存済み', target: 'tab-saved', index: 2 },
  '/account': { label: 'マイページ', target: 'tab-account', index: 3 },
} as const;

export type GuideRoute = keyof typeof guideTabs;
export type GuideTarget =
  | (typeof guideTabs)[GuideRoute]['target']
  | 'compose'
  | 'nearby'
  | 'home-map-switch'
  | 'discover-search'
  | 'discover-map';

type Step = {
  route: GuideRoute;
  target: GuideTarget;
  title: string;
  message: string;
};

function tabStep(route: GuideRoute, message: string): Step {
  const { label, target } = guideTabs[route];
  return { route, target, title: label, message };
}

export const interfaceGuideSteps: readonly Step[] = [
  tabStep('/', 'タイムラインで投稿を読めます。下に引っ張ると更新できます。'),
  {
    route: '/',
    target: 'compose',
    title: '投稿する',
    message: '右下のボタンからツーリングの記録を投稿できます。',
  },
  {
    route: '/',
    target: 'nearby',
    title: '近くの投稿を見る',
    message:
      '位置情報を許可すると、現在地の近くの投稿やスポットを確認できます。',
  },
  {
    route: '/',
    target: 'home-map-switch',
    title: '地図',
    message: '投稿にひもづくスポットを地図で確認できます。',
  },
  tabStep('/discover', '立ち寄りたいスポットを探せます。'),
  {
    route: '/discover',
    target: 'discover-search',
    title: '検索',
    message: 'スポット名や地名で検索できます。',
  },
  {
    route: '/discover',
    target: 'discover-map',
    title: '地図',
    message: '検索結果の場所を地図で確認できます。',
  },
  tabStep('/saved', '保存したスポットを見返せます。'),
  tabStep('/account', '保存したルートとログイン設定を管理できます。'),
];

type GuideProgress = 'pending' | 'complete';
type GuideState = 'loading' | 'idle' | 'replaying' | GuideProgress;
type GuideStorage = {
  read: () => Promise<string | null>;
  write: (progress: GuideProgress) => Promise<void>;
};

export function createInterfaceGuideModel(storage: GuideStorage) {
  let state: GuideState = 'loading';
  let restoration: Promise<void> | undefined;
  let writes = Promise.resolve();
  const listeners = new Set<() => void>();

  function publish(next: GuideState) {
    if (state === next) return;
    state = next;
    for (const listener of listeners) listener();
  }

  function restore() {
    restoration ??= storage
      .read()
      .catch(() => null)
      .then((saved) => {
        if (state !== 'loading') return;
        publish(saved === 'pending' || saved === 'complete' ? saved : 'idle');
      });
    return restoration;
  }

  function save(next: GuideProgress) {
    publish(next);
    writes = writes.then(() => storage.write(next).catch(() => undefined));
    return writes;
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    restore,
    async prepare() {
      await restore();
      if (state === 'idle') await save('pending');
      else await writes;
    },
    async replay() {
      await restore();
      publish('replaying');
    },
    finish: () => save('complete'),
  };
}
