import React, { useEffect } from 'react';
import { applyThemeToDocument, useConnectionStore, useUiStore } from '@/state';
import { LoadingState } from '@/components/ui';
import { OrcaLogo } from '@/components/OrcaLogo';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { PairingView } from '@/pages/PairingView';
import { AppShell } from '@/shell/AppShell';

export function App() {
  const hydrated = useConnectionStore((s) => s.hydrated);
  const pairing = useConnectionStore((s) => s.pairing);
  const hydrate = useConnectionStore((s) => s.hydrate);
  const theme = useUiStore((s) => s.theme);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  if (!hydrated) {
    return (
      <div className="h-full w-full bg-background text-foreground flex flex-col items-center justify-center gap-3">
        <OrcaLogo className="w-9 h-9 text-foreground opacity-90" />
        <LoadingState compact label="Initializing Orca for iPad…" />
      </div>
    );
  }

  return (
    <ErrorBoundary title="Orca for iPad encountered an error">
      {!pairing ? <PairingView /> : <AppShell />}
    </ErrorBoundary>
  );
}

export default App;
