import { Tabs } from 'expo-router';
import { PlatformPressable } from 'expo-router/react-navigation';
import {
  Bookmark,
  MessageSquare,
  Search,
  UserCircle,
} from 'lucide-react-native';

import { GuideAnchor, InterfaceGuide, guideTabs } from '@/features/onboarding';
import { useTheme } from '@/ui';

const tabs = [
  { name: 'index', icon: MessageSquare, ...guideTabs['/'] },
  { name: 'discover', icon: Search, ...guideTabs['/discover'] },
  { name: 'saved', icon: Bookmark, ...guideTabs['/saved'] },
  { name: 'account', icon: UserCircle, ...guideTabs['/account'] },
];

export default function TabLayout() {
  const { colors } = useTheme();

  return (
    <InterfaceGuide>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: colors.primary,
          tabBarInactiveTintColor: colors.mutedText,
          tabBarStyle: {
            backgroundColor: colors.surface,
            borderTopColor: colors.border,
          },
        }}
      >
        {tabs.map(({ name, label, target, icon: Icon }) => (
          <Tabs.Screen
            key={name}
            name={name}
            options={{
              title: label,
              tabBarIcon: ({ color, size }) => (
                <Icon color={color} size={size} />
              ),
              tabBarButton: (props) => (
                <GuideAnchor target={target} style={{ flex: 1 }}>
                  <PlatformPressable {...props} />
                </GuideAnchor>
              ),
            }}
          />
        ))}
      </Tabs>
    </InterfaceGuide>
  );
}
