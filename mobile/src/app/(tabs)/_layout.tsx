import { NativeTabs } from 'expo-router/native-tabs';

import { InterfaceGuide, guideTabs } from '@/features/onboarding';
import { useTheme } from '@/ui';

export default function TabLayout() {
  const { colors } = useTheme();

  return (
    <InterfaceGuide>
      <NativeTabs tintColor={colors.primary}>
        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Label>
            {guideTabs['/'].label}
          </NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon
            sf={{ default: 'text.bubble', selected: 'text.bubble.fill' }}
            md="chat"
          />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="discover">
          <NativeTabs.Trigger.Label>
            {guideTabs['/discover'].label}
          </NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf="magnifyingglass" md="search" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="saved">
          <NativeTabs.Trigger.Label>
            {guideTabs['/saved'].label}
          </NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon
            sf={{ default: 'bookmark', selected: 'bookmark.fill' }}
            md="bookmark"
          />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="account">
          <NativeTabs.Trigger.Label>
            {guideTabs['/account'].label}
          </NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon
            sf={{
              default: 'person.crop.circle',
              selected: 'person.crop.circle.fill',
            }}
            md="account_circle"
          />
        </NativeTabs.Trigger>
      </NativeTabs>
    </InterfaceGuide>
  );
}
