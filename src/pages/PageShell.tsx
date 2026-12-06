import React from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { useConnectionStore } from '@/state';
import { Button, ErrorBanner, IconButton, cn } from '@/components/ui';

export interface PageFrameProps {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  toolbar?: React.ReactNode;
  loading?: boolean;
  error?: string | null;
  onRefresh?: () => void;
  onClearError?: () => void;
  children: React.ReactNode;
  className?: string;
}

export function PageFrame({
  title,
  subtitle,
  icon,
  actions,
  toolbar,
  loading,
  error,
  onRefresh,
  onClearError,
  children,
  className,
}: PageFrameProps) {
  const status = useConnectionStore((s) => s.status);
  const connect = useConnectionStore((s) => s.connect);

  return (
    <div className={cn('flex flex-col h-full w-full min-h-0 bg-background overflow-hidden', className)}>
      {/* Top Page Header */}
      <div className="flex items-center justify-between gap-3 px-4 h-12 border-b border-border bg-sidebar/60 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {icon && <span className="text-muted-foreground shrink-0">{icon}</span>}
          <div className="min-w-0">
            <h1 className="text-sm font-semibold tracking-tight text-foreground truncate">{title}</h1>
            {subtitle && (
              <p className="text-[11px] text-muted-foreground truncate hidden sm:block">{subtitle}</p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {actions}
          {onRefresh && (
            <IconButton label={`Refresh ${title}`} size="sm" onClick={onRefresh}>
              <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
            </IconButton>
          )}
        </div>
      </div>

      {/* Optional Sub-toolbar (tabs, filters, search) */}
      {toolbar && (
        <div className="px-4 py-2 border-b border-border bg-sidebar/30 shrink-0 overflow-x-auto orca-scroll">
          {toolbar}
        </div>
      )}

      {/* Disconnected / Error banners */}
      {status !== 'connected' && (
        <div className="px-4 pt-3 shrink-0">
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-warning/10 border border-warning/25 text-xs">
            <span className="flex items-center gap-2 text-foreground">
              <WifiOff className="w-3.5 h-3.5 text-warning shrink-0" />
              <span>Remote host is {status}. Data will refresh once connected.</span>
            </span>
            <Button size="xs" variant="secondary" onClick={() => void connect()}>
              Reconnect
            </Button>
          </div>
        </div>
      )}

      {error && (
        <div className="px-4 pt-3 shrink-0">
          <ErrorBanner message={error} onRetry={onRefresh} onDismiss={onClearError} />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/** Extracts an array from heterogeneous RPC responses safely. */
export function extractList<T = Record<string, unknown>>(res: unknown, keys: string[] = ['items', 'list', 'data', 'rows', 'records']): T[] {
  if (Array.isArray(res)) return res as T[];
  if (res && typeof res === 'object') {
    const obj = res as Record<string, unknown>;
    for (const k of keys) {
      if (Array.isArray(obj[k])) return obj[k] as T[];
    }
  }
  return [];
}
