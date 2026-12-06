import React, { useState } from 'react';
import {
  ClipboardPaste,
  KeyRound,
  Link2,
  Lock,
  Radio,
  Server,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { useConnectionStore } from '@/state';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  ErrorBanner,
  SegmentedControl,
  StatusDot,
} from '@/components/ui';

type PairingMode = 'code' | 'direct';

export function PairingView() {
  const status = useConnectionStore((s) => s.status);
  const lastError = useConnectionStore((s) => s.lastError);
  const pairWithInput = useConnectionStore((s) => s.pairWithInput);
  const pairDirect = useConnectionStore((s) => s.pairDirect);

  const [mode, setMode] = useState<PairingMode>('code');
  const [pairingInput, setPairingInput] = useState('');
  const [wsUrl, setWsUrl] = useState('ws://');
  const [deviceToken, setDeviceToken] = useState('');
  const [publicKeyB64, setPublicKeyB64] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const busy = status === 'connecting' || status === 'authenticating';
  const errorMessage = localError || lastError;

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        nativeBridge.haptic('light');
        setPairingInput(text.trim());
        setLocalError(null);
      }
    } catch {
      setLocalError('Clipboard access is unavailable. Paste manually into the field.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    nativeBridge.haptic('medium');

    try {
      if (mode === 'code') {
        const trimmed = pairingInput.trim();
        if (!trimmed) {
          setLocalError('Paste an orca://pair?code=… URL or base64 pairing code.');
          return;
        }
        await pairWithInput(trimmed);
      } else {
        const trimmedUrl = wsUrl.trim();
        if (!trimmedUrl || trimmedUrl === 'ws://' || trimmedUrl === 'wss://') {
          setLocalError('Enter a valid WebSocket host URL (e.g. ws://192.168.1.42:6768).');
          return;
        }
        await pairDirect(
          trimmedUrl,
          deviceToken.trim() || undefined,
          publicKeyB64.trim() || undefined
        );
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to connect to remote Orca host.');
    }
  };

  return (
    <div className="h-full w-full bg-background text-foreground flex flex-col items-center justify-center p-4 sm:p-8 overflow-y-auto orca-scroll pt-safe pb-safe">
      <div className="w-full max-w-[480px] space-y-6">
        {/* Branding Header */}
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div className="w-12 h-12 rounded-2xl bg-card border border-border flex items-center justify-center shadow-sm">
            <img src="/logo.svg" alt="Orca" className="w-7 h-7 dark:invert" />
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">Orca for iPad</h1>
              <Badge variant="outline" className="font-mono text-[10px]">
                E2EE v2
              </Badge>
            </div>
            <p className="text-[13px] text-muted-foreground">
              Remote Engineering Workstation for iPad
            </p>
          </div>
        </div>

        {/* Main Pairing Card */}
        <div className="rounded-2xl border border-border bg-card shadow-lg overflow-hidden">
          <div className="p-4 sm:p-5 space-y-4">
            <SegmentedControl
              value={mode}
              onChange={(next) => {
                setMode(next);
                setLocalError(null);
              }}
              size="md"
              fullWidth
              options={[
                { value: 'code', label: 'Pairing Code', icon: <Link2 className="w-3.5 h-3.5" /> },
                { value: 'direct', label: 'Direct Host', icon: <Server className="w-3.5 h-3.5" /> },
              ]}
            />

            {errorMessage && (
              <ErrorBanner
                title="Connection failed"
                message={errorMessage}
                onDismiss={() => setLocalError(null)}
              />
            )}

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {mode === 'code' ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label htmlFor="orca-pairing-code" className="text-xs font-medium text-foreground">
                      Pairing URL or Code
                    </label>
                    <button
                      type="button"
                      onClick={() => void handlePaste()}
                      className="inline-flex items-center gap-1 text-[11.5px] font-medium text-muted-foreground hover-text-fg cursor-pointer"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5" />
                      <span>Paste</span>
                    </button>
                  </div>
                  <textarea
                    id="orca-pairing-code"
                    rows={3}
                    value={pairingInput}
                    onChange={(e) => setPairingInput(e.target.value)}
                    placeholder="orca://pair?code=eyJlbmRwb2ludCI6..."
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    className="w-full rounded-xl bg-surface border border-border px-3 py-2.5 text-xs font-mono text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-ring resize-none"
                  />
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label htmlFor="orca-ws-url" className="text-xs font-medium text-foreground">
                      Remote WebSocket URL
                    </label>
                    <input
                      id="orca-ws-url"
                      type="url"
                      value={wsUrl}
                      onChange={(e) => setWsUrl(e.target.value)}
                      placeholder="ws://192.168.1.42:6768 or ws://100.x.y.z:6768"
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                      className="w-full h-10 rounded-xl bg-surface border border-border px-3 text-xs font-mono text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="orca-device-token" className="text-xs font-medium text-foreground">
                      Device Token <span className="text-muted-foreground font-normal">(optional)</span>
                    </label>
                    <div className="relative">
                      <KeyRound className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="orca-device-token"
                        type="password"
                        value={deviceToken}
                        onChange={(e) => setDeviceToken(e.target.value)}
                        placeholder="Bearer / paired device token"
                        autoCapitalize="off"
                        autoCorrect="off"
                        className="w-full h-10 rounded-xl bg-surface border border-border pl-9 pr-3 text-xs font-mono text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="orca-pubkey" className="text-xs font-medium text-foreground">
                      Host X25519 Public Key <span className="text-muted-foreground font-normal">(optional, base64)</span>
                    </label>
                    <input
                      id="orca-pubkey"
                      type="text"
                      value={publicKeyB64}
                      onChange={(e) => setPublicKeyB64(e.target.value)}
                      placeholder="Enables end-to-end encryption when provided"
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                      className="w-full h-10 rounded-xl bg-surface border border-border px-3 text-xs font-mono text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                  </div>
                </div>
              )}

              {/* Connection status progress */}
              {busy && (
                <div className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-surface border border-border text-xs text-muted-foreground">
                  <StatusDot kind="working" pulse size="sm" />
                  <span>
                    {status === 'authenticating'
                      ? 'Completing E2EE v2 handshake & authenticating device…'
                      : 'Connecting to remote Orca host…'}
                  </span>
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                size="touch"
                loading={busy}
                icon={<Radio className="w-4 h-4" />}
                className="w-full"
              >
                {busy ? 'Connecting…' : 'Connect to Orca Host'}
              </Button>
            </form>
          </div>

          {/* Inline instructions */}
          <div className="px-4 sm:px-5 py-3.5 border-t border-border bg-surface/60 space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              How to get a pairing code
            </div>
            <div className="space-y-2 text-xs text-muted-foreground leading-relaxed">
              <div className="flex items-start gap-2">
                <Server className="w-3.5 h-3.5 shrink-0 mt-0.5 text-foreground/70" />
                <span>
                  <strong className="text-foreground font-medium">Orca Desktop:</strong> Open{' '}
                  <span className="font-mono text-[11px] text-foreground">
                    Settings → Remote Orca Servers → Share this computer
                  </span>
                  .
                </span>
              </div>
              <div className="flex items-start gap-2">
                <Terminal className="w-3.5 h-3.5 shrink-0 mt-0.5 text-foreground/70" />
                <span>
                  <strong className="text-foreground font-medium">Headless host:</strong> Run{' '}
                  <code className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-card border border-border text-foreground">
                    orca serve --pairing-address &lt;ip&gt;
                  </code>
                  .
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Security & persistence note */}
        <div className="flex items-center justify-center gap-2 text-[11.5px] text-muted-foreground text-center px-2">
          <ShieldCheck className="w-4 h-4 text-success shrink-0" />
          <span>
            Direct LAN or Tailscale connection. Credentials are stored in iPadOS Keychain; terminals &amp; agents keep running on your host.
          </span>
          <Lock className="w-3.5 h-3.5 shrink-0 opacity-60 hidden sm:inline" />
        </div>
      </div>
    </div>
  );
}
