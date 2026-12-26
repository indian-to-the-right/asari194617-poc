import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import type { RegistrationTicket } from '@/api';
import { EmailCallbackScreen, RegisterProfileScreen } from '@/features/account';
import { emailTokenFromLink } from '@/features/home/emailToken';
import { useOnboarding } from '@/features/onboarding';

export default function EmailVerifyRoute() {
  const { token, '#': fragment } = useLocalSearchParams<{
    token?: string;
    '#'?: string;
  }>();
  const linkToken = emailTokenFromLink(token, fragment);
  const [registration, setRegistration] = useState<{
    linkToken?: string;
    ticket: RegistrationTicket;
  }>();
  const { complete } = useOnboarding();

  async function finish() {
    await complete().catch(() => undefined);
    router.dismissTo('/');
  }

  function goBack() {
    router.dismissTo('/auth/start');
  }

  if (registration && registration.linkToken === linkToken) {
    return (
      <RegisterProfileScreen
        registrationTicket={registration.ticket}
        onComplete={() => void finish()}
        onBack={goBack}
      />
    );
  }

  return (
    <EmailCallbackScreen
      token={linkToken}
      onSignedIn={() => void finish()}
      onRegister={(ticket) => setRegistration({ linkToken, ticket })}
      onBack={goBack}
    />
  );
}
