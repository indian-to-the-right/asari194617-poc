import { useFocusEffect } from 'expo-router';
import { Clock3, Search, TrendingUp, X } from 'lucide-react-native';
import {
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type ReactNode,
} from 'react';
import {
  BackHandler,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';

import { api } from '@/api';
import {
  Button,
  Card,
  IconButton,
  Row,
  TextField,
  ThemedText,
  useTheme,
} from '@/ui';

import {
  cleanSearchTerm,
  createSearchHistory,
  MAX_SEARCH_LENGTH,
  searchTermKey,
  SEED_SEARCH_TERMS,
  type HistoryDeletion,
} from './searchHistory';
import { searchStorage } from './searchStorage';

const history = createSearchHistory(searchStorage);

type SpotSearchProps = {
  active: boolean;
  onActiveChange: (active: boolean) => void;
  onSearch: (query: string) => void;
  query: string;
};

export function SpotSearch({
  active,
  onActiveChange,
  onSearch,
  query,
}: SpotSearchProps) {
  const { colors, spacing } = useTheme();
  const [draft, setDraft] = useState('');
  const [popular, setPopular] = useState<string[] | null>(null);
  const [historyDeleteFailed, setHistoryDeleteFailed] = useState(false);
  const recent = useSyncExternalStore(
    history.subscribe,
    history.getSnapshot,
    history.getServerSnapshot,
  );
  const value = active ? draft : query;

  useEffect(() => {
    void history.load();
  }, []);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void api
      .getSearchSuggestions(controller.signal)
      .then(({ popular }) => {
        if (!controller.signal.aborted && Array.isArray(popular)) {
          setPopular(
            popular.filter(
              (term) => typeof term === 'string' && cleanSearchTerm(term),
            ),
          );
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [active]);

  const dismiss = useCallback(() => {
    Keyboard.dismiss();
    onActiveChange(false);
  }, [onActiveChange]);

  useFocusEffect(useCallback(() => () => dismiss(), [dismiss]));

  useEffect(() => {
    if (!active || Platform.OS !== 'android') return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      dismiss();
      return true;
    });
    return () => back.remove();
  }, [active, dismiss]);

  function submit(text: string) {
    const term = cleanSearchTerm(text);
    if (term) {
      void history.dispatch({ type: 'remember', query: term });
      const key = searchTermKey(term);
      const curated = [...(popular ?? []), ...SEED_SEARCH_TERMS].find(
        (candidate) => searchTermKey(candidate) === key,
      );
      if (curated) void api.recordSearch(curated).catch(() => {});
    }
    onSearch(term);
    dismiss();
  }

  async function deleteHistory(action: HistoryDeletion) {
    setHistoryDeleteFailed(false);
    const saved = await history.dispatch(action);
    if (!saved) setHistoryDeleteFailed(true);
  }

  const draftQuery = cleanSearchTerm(draft);
  const draftKey = searchTermKey(draftQuery);
  const typedSearch = Boolean(draftKey && draftKey !== searchTermKey(query));
  const matchesDraft = (term: string) => {
    const key = searchTermKey(term);
    return !typedSearch || (key.includes(draftKey) && key !== draftKey);
  };
  const visibleRecent = recent.filter(matchesDraft);
  const recentKeys = new Set(visibleRecent.map(searchTermKey));
  const hasPopular = Boolean(popular?.length);
  const visiblePopular = (
    hasPopular && popular ? popular : SEED_SEARCH_TERMS
  ).filter(
    (term) => matchesDraft(term) && !recentKeys.has(searchTermKey(term)),
  );

  return (
    <View
      onBlur={(event) => {
        if (Platform.OS !== 'web' || !active) return;
        const { currentTarget, relatedTarget } =
          event as unknown as FocusEvent<HTMLElement>;
        if (relatedTarget && !currentTarget.contains(relatedTarget)) dismiss();
      }}
      onKeyDownCapture={(event) => {
        const keyboard = event.nativeEvent as unknown as KeyboardEvent;
        if (
          Platform.OS === 'web' &&
          active &&
          keyboard.key === 'Escape' &&
          !keyboard.isComposing
        ) {
          event.preventDefault();
          dismiss();
        }
      }}
      style={{ gap: spacing.md }}
    >
      <Row>
        <View style={styles.field}>
          <TextField
            accessibilityLabel="地名やスポット名で探す"
            autoCorrect={false}
            maxLength={MAX_SEARCH_LENGTH}
            onChangeText={setDraft}
            onFocus={() => {
              if (!active) {
                setDraft(query);
                onActiveChange(true);
              }
            }}
            onSubmitEditing={(event) => submit(event.nativeEvent.text)}
            placeholder="地名やスポット名で探す"
            returnKeyType="search"
            selectTextOnFocus
            style={{
              paddingLeft: spacing.xxl + spacing.sm,
              paddingRight: value ? 44 : spacing.md,
            }}
            value={value}
          />
          <View
            pointerEvents="none"
            style={[styles.leadingIcon, { left: spacing.md }]}
          >
            <Search aria-hidden color={colors.mutedText} size={19} />
          </View>
          {value ? (
            <IconButton
              label="検索欄を空にする"
              icon={<X aria-hidden color={colors.mutedText} size={19} />}
              onPress={() => {
                if (active) {
                  setDraft('');
                } else {
                  onSearch('');
                }
              }}
              style={styles.clearField}
              variant="plain"
            />
          ) : null}
        </View>
        {active ? (
          <Button
            label="閉じる"
            onPress={dismiss}
            style={{ paddingHorizontal: spacing.sm }}
            variant="ghost"
          />
        ) : null}
      </Row>
      {active ? (
        <View style={{ gap: spacing.md }}>
          {typedSearch ? (
            <Card style={{ padding: spacing.xs }}>
              <SuggestionRow
                icon={<Search aria-hidden color={colors.primary} size={18} />}
                label={`「${draftQuery}」で探す`}
                onPress={() => submit(draftQuery)}
              />
            </Card>
          ) : null}
          {historyDeleteFailed ? (
            <ThemedText
              accessibilityLiveRegion="polite"
              accessibilityRole="alert"
              tone="danger"
              variant="small"
            >
              検索履歴を削除できませんでした。もう一度お試しください。
            </ThemedText>
          ) : null}
          {visibleRecent.length > 0 ? (
            <Card style={styles.suggestionCard}>
              <Row style={{ paddingHorizontal: spacing.md }}>
                <ThemedText
                  accessibilityRole="header"
                  style={styles.field}
                  variant="small"
                >
                  最近検索した言葉で探す
                </ThemedText>
                <Button
                  label="履歴をすべて消す"
                  onPress={() => void deleteHistory({ type: 'clear' })}
                  style={{ paddingHorizontal: spacing.sm }}
                  variant="ghost"
                />
              </Row>
              {visibleRecent.map((term) => (
                <Row key={term} style={{ gap: 0 }}>
                  <SuggestionRow
                    icon={
                      <Clock3 aria-hidden color={colors.mutedText} size={18} />
                    }
                    label={term}
                    onPress={() => submit(term)}
                  />
                  <IconButton
                    label={`「${term}」を履歴から消す`}
                    icon={<X aria-hidden color={colors.mutedText} size={17} />}
                    onPress={() =>
                      void deleteHistory({ type: 'remove', query: term })
                    }
                    variant="plain"
                  />
                </Row>
              ))}
            </Card>
          ) : null}
          {visiblePopular.length > 0 ? (
            <Card style={styles.suggestionCard}>
              <ThemedText
                accessibilityRole="header"
                style={{ padding: spacing.md }}
                variant="small"
              >
                {hasPopular ? 'よく検索される言葉で探す' : 'この言葉で探す'}
              </ThemedText>
              {visiblePopular.map((term) => (
                <SuggestionRow
                  key={term}
                  icon={
                    hasPopular ? (
                      <TrendingUp
                        aria-hidden
                        color={colors.primary}
                        size={18}
                      />
                    ) : (
                      <Search aria-hidden color={colors.mutedText} size={18} />
                    )
                  }
                  label={term}
                  onPress={() => submit(term)}
                />
              ))}
            </Card>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function SuggestionRow({
  icon,
  label,
  onPress,
}: {
  icon: ReactNode;
  label: string;
  onPress: () => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onBlur={() => setFocused(false)}
      onFocus={() => setFocused(true)}
      onPress={onPress}
      style={({ pressed }) => [
        styles.suggestionRow,
        {
          borderRadius: radius.md,
          gap: spacing.md,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm,
        },
        (pressed || focused) && { backgroundColor: colors.primarySubtle },
      ]}
    >
      {icon}
      <ThemedText numberOfLines={2} style={styles.field}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  field: { flex: 1 },
  leadingIcon: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },
  clearField: { position: 'absolute', right: 0, top: 0, bottom: 0 },
  suggestionCard: { padding: 4, gap: 0 },
  suggestionRow: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    flexDirection: 'row',
  },
});
