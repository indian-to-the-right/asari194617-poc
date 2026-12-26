import { router } from 'expo-router';
import { useState } from 'react';

import { api } from '../../api';
import { Button, TextField, ThemedText } from '../../ui';
import { draftLoginPath } from './draftLoginPath';

// Opening the email in another browser tab would lose the in-memory draft.
export function DraftLoginLink() {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string>();

  function submit() {
    const path = draftLoginPath(value, window.location.origin, api.baseUrl);
    if (!path) {
      setError('届いたメールからログインリンク全体をコピーしてください。');
      return;
    }
    setValue('');
    router.replace(path);
  }

  return (
    <>
      <ThemedText accessibilityLiveRegion="polite">
        下書きをこのタブで復元します。届いたメールのリンクを開かずにコピーし、ここに貼り付けてください。
      </ThemedText>
      <TextField
        label="ログインリンク（必須）"
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        value={value}
        error={error}
        onChangeText={(next) => {
          setValue(next);
          setError(undefined);
        }}
        onSubmitEditing={submit}
      />
      <Button label="このタブでログインする" onPress={submit} />
    </>
  );
}
