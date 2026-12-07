import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ClipboardPaste,
  KeyRound,
  Layers,
  Link2,
  Lock,
  Radio,
  Server,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { useConnectionStore } from '@/state';
import { deriveHostLabel, parsePairingInput } from '@/protocol/pairing';
import type { PairingOffer } from '@/protocol/pairing';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  ErrorBanner,
  SegmentedControl,
  StatusDot,
} from '@/components/ui';
import { OrcaLogo } from '@/components/OrcaLogo';

type PairingMode = 'code' | 'direct';

const CAPABILITIES = [
  {
    icon: Terminal,
    title: 'Persistent Remote PTYs',
    desc: 'Hardware-accelerated terminals with scrollback that stay alive across sleep & network drops.',
  },
  {
    icon: Bot,
    title: 'Structured AI Agents',
    desc: 'Stream Claude, Codex & Gemini turns with live tool cards, diffs, and approval gates.',
  },
  {
    icon: Layers,
    title: 'Full Fork Studio',
    desc: 'All 9 private fork hubs — Git Control, Plans, Reports, Orchestra, AI Usage & more.',
  },
  {
    icon: ShieldCheck,
    title: 'E2EE v2 Encrypted',
    desc: 'Direct LAN or Tailscale transport with X25519 key exchange and iPadOS Keychain storage.',
  },
];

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

  // Live-parse pasted pairing offer so users see verified host metadata before connecting
  const parsedPreview = useMemo<{
    offer: PairingOffer | null;
    hostLabel: string | null;
    invalidHint: string | null;
  }>(() => {
    const trimmed = pairingInput.trim();
    if (!trimmed) {
      return { offer: null, hostLabel: null, invalidHint: null };
    }
    try {
      const offer = parsePairingInput(trimmed);
      return {
        offer,
        hostLabel: deriveHostLabel(offer.endpoint, offer.hostDescriptor),
        invalidHint: null,
      };
    } catch (err) {
      return {
        offer: null,
        hostLabel: null,
        invalidHint:
          trimmed.length > 16
            ? err instanceof Error
              ? err.message
              : 'Unrecognized pairing code format'
            : null,
      };
    }
  }, [pairingInput]);

  const handlePaste = async () => {
    try {
      const text = await nativeBridge.readText();
      if (text) {
        nativeBridge.haptic('light');
        setPairingInput(text.trim());
        setLocalError(null);
      } else {
        setLocalError('Clipboard is empty. Copy a pairing URL from your Orca host first.');
      }
    } catch {
      setLocalError(
        'Clipboard access is unavailable. Paste manually into the field.'
      );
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
          setLocalError(
            'Paste an orca://pair?code=… URL or base64 pairing code.'
          );
          return;
        }
        await pairWithInput(trimmed);
      } else {
        const trimmedUrl = wsUrl.trim();
        if (!trimmedUrl || trimmedUrl === 'ws://' || trimmedUrl === 'wss://') {
          setLocalError(
            'Enter a valid WebSocket host URL (e.g. ws://192.168.1.42:6768).'
          );
          return;
        }
        await pairDirect(
          trimmedUrl,
          deviceToken.trim() || undefined,
          publicKeyB64.trim() || undefined
        );
      }
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Failed to connect to remote Orca host.'
      );
    }
  };

  return (
    <div className="h-full w-full bg-background orca-hero-glow text-foreground overflow-y-auto orca-scroll pt-safe pb-safe">
      <div className="min-h-full w-full max-w-6xl mx-auto px-5 py-8 sm:px-8 lg:px-10 flex items-center justify-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          {/* Left Hero Column: Orca Workstation Showcase + 2-Step Setup Guide */}
          <div className="lg:col-span-7 space-y-6">
            <div className="space-y-3.5">
              <div className="inline-flex items-center gap-2.5">
                <div className="w-12 h-12 rounded-[14px] orca-card flex items-center justify-center shrink-0 text-foreground">
                  <OrcaLogo className="w-7 h-7" />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="font-mono text-[10.5px]">
                    {nativeBridge.isNativeMac ? 'macOS Workstation' : 'iPadOS Workstation'}
                  </Badge>
                  <Badge variant="success" className="font-mono text-[10.5px]">
                    <Lock className="w-3 h-3" />
                    E2EE v2
                  </Badge>
                </div>
              </div>

              <div className="space-y-1.5">
                <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
                  {nativeBridge.isNativeMac ? 'Orca Remote' : 'Orca for iPad'}
                </h1>
                <p className="text-sm text-muted-foreground leading-relaxed max-w-xl">
                  Connect to your Mac or Linux Orca host over LAN or Tailscale for
                  persistent terminals, structured AI agents, and the complete
                  Private Fork Studio.
                </p>
              </div>
            </div>

            {/* 2x2 Capability Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {CAPABILITIES.map((cap) => {
                const Icon = cap.icon;
                return (
                  <div
                    key={cap.title}
                    className="orca-card rounded-[14px] p-3.5 flex items-start gap-3"
                  >
                    <div className="w-8 h-8 rounded-[9px] bg-surface border border-border flex items-center justify-center text-foreground/85 shrink-0 mt-0.5">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-[13px] font-semibold tracking-tight text-foreground">
                        {cap.title}
                      </div>
                      <p className="text-[11.5px] text-muted-foreground leading-relaxed">
                        {cap.desc}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 2-Step Host Setup Guide */}
            <div className="orca-card rounded-[14px] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Host Setup · 2 Ways to Pair
                </span>
                <Badge variant="ai" className="text-[10px]">
                  runtime scope recommended
                </Badge>
              </div>
              <div className="space-y-2.5 text-xs text-muted-foreground leading-relaxed">
                <div className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-surface border border-border text-[10.5px] font-semibold text-foreground flex items-center justify-center shrink-0 mt-0.5 orca-tabular">
                    1
                  </span>
                  <span>
                    <strong className="text-foreground font-medium">
                      Orca Desktop:
                    </strong>{' '}
                    Open{' '}
                    <span className="font-mono text-[11px] text-foreground">
                      Settings → Remote Orca Servers → Share this computer
                    </span>{' '}
                    and copy the pairing link.
                  </span>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-surface border border-border text-[10.5px] font-semibold text-foreground flex items-center justify-center shrink-0 mt-0.5 orca-tabular">
                    2
                  </span>
                  <span>
                    <strong className="text-foreground font-medium">
                      Headless / Full Runtime Scope:
                    </strong>{' '}
                    Run{' '}
                    <code className="font-mono text-[11px] px-1.5 py-0.5 rounded-md bg-surface border border-border text-foreground">
                      orca serve --pairing-address &lt;ip&gt;
                    </code>{' '}
                    to unlock all 9 Fork Studio pages &amp; write operations.
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Frosted Elevated Pairing Card */}
          <div className="lg:col-span-5 w-full max-w-[480px] mx-auto lg:max-w-none space-y-3.5">
            <div className="rounded-2xl orca-popover overflow-hidden">
              <div className="p-5 sm:p-6 space-y-4">
                <div className="space-y-1">
                  <h2 className="text-[15px] font-semibold tracking-tight text-foreground">
                    Pair Remote Host
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Paste a pairing offer or connect directly to a WebSocket endpoint.
                  </p>
                </div>

                <SegmentedControl
                  value={mode}
                  onChange={(next) => {
                    setMode(next);
                    setLocalError(null);
                  }}
                  size="md"
                  fullWidth
                  options={[
                    {
                      value: 'code',
                      label: 'Pairing Code',
                      icon: <Link2 className="w-3.5 h-3.5" />,
                    },
                    {
                      value: 'direct',
                      label: 'Direct Host',
                      icon: <Server className="w-3.5 h-3.5" />,
                    },
                  ]}
                />

                {errorMessage && (
                  <ErrorBanner
                    title="Connection failed"
                    message={errorMessage}
                    onDismiss={() => setLocalError(null)}
                  />
                )}

                <form
                  onSubmit={(e) => void handleSubmit(e)}
                  className="space-y-4"
                >
                  {mode === 'code' ? (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="orca-pairing-code"
                          className="text-xs font-medium text-foreground"
                        >
                          Pairing URL or Base64 Offer
                        </label>
                        <button
                          type="button"
                          onClick={() => void handlePaste()}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11.5px] font-medium text-foreground/85 bg-surface border border-border hover:bg-muted cursor-pointer transition-colors"
                        >
                          <ClipboardPaste className="w-3.5 h-3.5" />
                          <span>Paste</span>
                        </button>
                      </div>

                      <textarea
                        id="orca-pairing-code"
                        rows={4}
                        value={pairingInput}
                        onChange={(e) => {
                          setPairingInput(e.target.value);
                          setLocalError(null);
                        }}
                        placeholder="orca://pair?code=eyJlbmRwb2ludCI6..."
                        spellCheck={false}
                        autoCapitalize="off"
                        autoCorrect="off"
                        className="w-full rounded-[12px] bg-editor-surface border border-border px-3.5 py-2.5 text-xs font-mono text-foreground placeholder:text-muted-foreground/65 focus:outline-none focus:ring-2 focus:ring-ring/40 resize-none"
                      />

                      {/* Instant Live Preview Pill when a valid pairing offer is pasted */}
                      {parsedPreview.offer && (
                        <div className="rounded-[12px] bg-success/8 border border-success/25 p-3 space-y-2 animate-orca-in">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                              <span className="text-xs font-semibold text-foreground truncate">
                                {parsedPreview.hostLabel}
                              </span>
                            </div>
                            <Badge variant="success" className="text-[10px] shrink-0">
                              <ShieldCheck className="w-3 h-3" />
                              E2EE v2 Verified
                            </Badge>
                          </div>

                          <div className="text-[11px] font-mono text-muted-foreground truncate">
                            {parsedPreview.offer.endpoint}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant={
                                parsedPreview.offer.scope === 'mobile'
                                  ? 'warning'
                                  : 'ai'
                              }
                            >
                              scope: {parsedPreview.offer.scope ?? 'runtime'}
                            </Badge>
                            {parsedPreview.offer.hostDescriptor?.platform && (
                              <Badge variant="outline">
                                {parsedPreview.offer.hostDescriptor.platform}
                              </Badge>
                            )}
                            {parsedPreview.offer.scope === 'mobile' && (
                              <span className="inline-flex items-center gap-1 text-[10.5px] text-warning">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                Limited write/fork scope
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {!parsedPreview.offer && parsedPreview.invalidHint && (
                        <div className="text-[11.5px] text-warning bg-warning/10 border border-warning/25 rounded-[10px] px-3 py-2">
                          {parsedPreview.invalidHint}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="orca-ws-url"
                          className="text-xs font-medium text-foreground"
                        >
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
                          className="w-full h-11 rounded-[11px] bg-editor-surface border border-border px-3.5 text-xs font-mono text-foreground placeholder:text-muted-foreground/65 focus:outline-none focus:ring-2 focus:ring-ring/40"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="orca-device-token"
                          className="text-xs font-medium text-foreground"
                        >
                          Device Token{' '}
                          <span className="text-muted-foreground font-normal">
                            (optional)
                          </span>
                        </label>
                        <div className="relative">
                          <KeyRound className="w-3.5 h-3.5 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <input
                            id="orca-device-token"
                            type="password"
                            value={deviceToken}
                            onChange={(e) => setDeviceToken(e.target.value)}
                            placeholder="Bearer / paired device token"
                            autoCapitalize="off"
                            autoCorrect="off"
                            className="w-full h-11 rounded-[11px] bg-editor-surface border border-border pl-9 pr-3.5 text-xs font-mono text-foreground placeholder:text-muted-foreground/65 focus:outline-none focus:ring-2 focus:ring-ring/40"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="orca-pubkey"
                          className="text-xs font-medium text-foreground"
                        >
                          Host X25519 Public Key{' '}
                          <span className="text-muted-foreground font-normal">
                            (optional, base64)
                          </span>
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
                          className="w-full h-11 rounded-[11px] bg-editor-surface border border-border px-3.5 text-xs font-mono text-foreground placeholder:text-muted-foreground/65 focus:outline-none focus:ring-2 focus:ring-ring/40"
                        />
                      </div>
                    </div>
                  )}

                  {busy && (
                    <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-[11px] bg-surface border border-border text-xs text-muted-foreground">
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
                    {busy
                      ? 'Connecting…'
                      : parsedPreview.hostLabel && mode === 'code'
                        ? `Connect to ${parsedPreview.hostLabel}`
                        : 'Connect to Orca Host'}
                  </Button>
                </form>
              </div>
            </div>

            <div className="flex items-center justify-center gap-2 text-[11.5px] text-muted-foreground text-center px-2">
              <ShieldCheck className="w-4 h-4 text-success shrink-0" />
              <span>
                Credentials stored in {nativeBridge.isNativeMac ? 'macOS' : 'iPadOS'} Keychain · Remote terminals &amp;
                agents stay alive continuously.
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
