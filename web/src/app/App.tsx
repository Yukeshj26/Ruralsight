import { useState } from 'react';
import { RouterProvider } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { createAppRouter } from './router';

type AppRouter = ReturnType<typeof createAppRouter>;

export default function App({ router }: { router?: AppRouter }) {
  const [appRouter] = useState<AppRouter>(() => router ?? createAppRouter());
  return (
    <I18nProvider>
      <RouterProvider router={appRouter} />
    </I18nProvider>
  );
}
