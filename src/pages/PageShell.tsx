import React from 'react';
import { RefreshCw } from 'lucide-react';
import { ErrorBanner, IconButton, cn } from '@/components/ui';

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
  const hasContextRow = Boolean(subtitle || actions || onRefresh);

  return (
    <div
      className={cn(
        'flex flex-col h-full w-full min-h-0 bg-background overflow-hidden',
        className
      )}
    >
      {/* Sleek Unified Page Context Strip (TopBar already displays breadcrumb title) */}
      {(hasContextRow || toolbar) && (
        <div className="border-b border-border bg-sidebar/55 shrink-0">
          {hasContextRow && (
            <div className="flex items-center justify-between gap-3 px-4 min-h-[40px] py-1.5">
              <div className="flex items-center gap-2 min-w-0">
                {icon && (
                  <span className="text-muted-foreground shrink-0 flex items-center">
                    {icon}
                  </span>
                )}
                <span className="text-xs font-medium text-foreground/90 truncate sm:hidden">
                  {title}
                </span>
                {subtitle ? (
                  <p className="text-xs text-muted-foreground truncate hidden sm:block">
                    {subtitle}
                  </p>
                ) : (
                  <span className="text-xs font-medium text-muted-foreground truncate hidden sm:block">
                    {title}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {actions}
                {onRefresh && (
                  <IconButton
                    label={`Refresh ${title}`}
                    size="xs"
                    onClick={onRefresh}
                  >
                    <RefreshCw
                      className={cn('w-3.5 h-3.5', loading && 'animate-spin')}
                    />
                  </IconButton>
                )}
              </div>
            </div>
          )}

          {toolbar && (
            <div
              className={cn(
                'px-4 pb-2 overflow-x-auto orca-scroll',
                !hasContextRow && 'pt-2'
              )}
            >
              {toolbar}
            </div>
          )}
        </div>
      )}

      {/* Page-level RPC Error Banner (Disconnected banner lives once in AppShell) */}
      {error && (
        <div className="px-4 pt-3 shrink-0">
          <ErrorBanner
            message={error}
            onRetry={onRefresh}
            onDismiss={onClearError}
          />
        </div>
      )}

      {/* Main Content Canvas */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>
    </div>
  );
}

/** Extracts an array from heterogeneous RPC responses safely. */
export function extractList<T = Record<string, unknown>>(
  res: unknown,
  keys: string[] = ['items', 'list', 'data', 'rows', 'records']
): T[] {
  if (Array.isArray(res)) return res as T[];
  if (res && typeof res === 'object') {
    const obj = res as Record<string, unknown>;
    for (const k of keys) {
      if (Array.isArray(obj[k])) return obj[k] as T[];
    }
  }
  return [];
}
