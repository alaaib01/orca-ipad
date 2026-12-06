import React, { useEffect } from 'react';
import { AlertCircle, Loader2, X } from 'lucide-react';

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

/* --------------------------------- Button --------------------------------- */

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'touch';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: React.ReactNode;
}

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-primary-foreground border border-transparent hover:opacity-90 active:opacity-80',
  secondary:
    'bg-muted text-foreground border border-border hover:bg-surface active:opacity-85',
  outline:
    'bg-transparent text-foreground border border-border hover-surface',
  ghost:
    'bg-transparent text-muted-foreground border border-transparent hover-surface hover-text-fg',
  danger:
    'bg-destructive/15 text-destructive border border-destructive/30 hover:bg-destructive/25 active:bg-destructive/30',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  xs: 'h-7 px-2 text-[11.5px] gap-1 rounded-md',
  sm: 'h-8 px-2.5 text-xs gap-1.5 rounded-md',
  md: 'h-9 px-3 text-[13px] gap-1.5 rounded-lg',
  touch: 'min-h-[44px] px-4 text-sm gap-2 rounded-lg',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'secondary', size = 'sm', loading, icon, disabled, children, ...props }, ref) => (
    <button
      ref={ref}
      type={props.type ?? 'button'}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center font-medium whitespace-nowrap select-none cursor-pointer transition-colors disabled:opacity-45 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className
      )}
      {...props}
    >
      {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : icon ? <span className="shrink-0 flex items-center">{icon}</span> : null}
      {children}
    </button>
  )
);
Button.displayName = 'Button';

/* ------------------------------- IconButton ------------------------------- */

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'touch';
  label: string;
}

const ICON_BUTTON_SIZES = {
  xs: 'h-7 w-7 rounded-md',
  sm: 'h-8 w-8 rounded-md',
  md: 'h-9 w-9 rounded-lg',
  touch: 'h-11 w-11 rounded-lg',
};

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ className, active, size = 'sm', label, children, ...props }, ref) => (
    <button
      ref={ref}
      type={props.type ?? 'button'}
      aria-label={label}
      title={props.title ?? label}
      className={cn(
        'inline-flex items-center justify-center shrink-0 select-none cursor-pointer transition-colors disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        active
          ? 'bg-muted text-foreground border border-border'
          : 'text-muted-foreground border border-transparent hover-surface hover-text-fg',
        ICON_BUTTON_SIZES[size],
        className
      )}
      {...props}
    >
      {children}
    </button>
  )
);
IconButton.displayName = 'IconButton';

/* ---------------------------------- Badge --------------------------------- */

export type BadgeVariant = 'neutral' | 'success' | 'warning' | 'danger' | 'ai' | 'unread' | 'outline';

const BADGE_VARIANTS: Record<BadgeVariant, string> = {
  neutral: 'bg-muted text-muted-foreground border-border',
  success: 'bg-success/15 text-success border-success/25',
  warning: 'bg-warning/15 text-warning border-warning/25',
  danger: 'bg-destructive/15 text-destructive border-destructive/25',
  ai: 'bg-ai-action/15 text-ai-action border-ai-action/25',
  unread: 'bg-unread/15 text-unread border-unread/25',
  outline: 'bg-transparent text-muted-foreground border-border',
};

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge({ className, variant = 'neutral', ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] leading-tight font-medium rounded border whitespace-nowrap',
        BADGE_VARIANTS[variant],
        className
      )}
      {...props}
    />
  );
}

/* ---------------------------- SegmentedControl ---------------------------- */

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  badge?: string | number;
}

export interface SegmentedControlProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: Array<SegmentedOption<T>>;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  className?: string;
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  size = 'sm',
  fullWidth,
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="tablist"
      className={cn(
        'inline-flex items-center p-0.5 bg-surface border border-border rounded-lg',
        fullWidth && 'w-full',
        className
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 font-medium rounded-md transition-colors cursor-pointer select-none whitespace-nowrap',
              fullWidth && 'flex-1',
              size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-9 px-3 text-[13px]',
              active
                ? 'bg-card text-foreground shadow-xs border border-border/80'
                : 'text-muted-foreground border border-transparent hover-text-fg'
            )}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {opt.badge !== undefined && (
              <span className="text-[10px] px-1 rounded bg-muted text-muted-foreground">{opt.badge}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------- PanelHeader ------------------------------ */

export interface PanelHeaderProps {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export function PanelHeader({ title, subtitle, icon, actions, className }: PanelHeaderProps) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-2 h-10 px-3 border-b border-border bg-sidebar shrink-0',
        className
      )}
    >
      <div className="flex items-center gap-2 min-w-0">
        {icon && <span className="text-muted-foreground shrink-0">{icon}</span>}
        <h2 className="text-xs font-semibold tracking-tight text-foreground truncate">{title}</h2>
        {subtitle && (
          <span className="text-[11px] text-muted-foreground truncate hidden sm:inline">{subtitle}</span>
        )}
      </div>
      {actions && <div className="flex items-center gap-1 shrink-0">{actions}</div>}
    </div>
  );
}

/* ------------------------------- EmptyState ------------------------------- */

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  compact?: boolean;
  className?: string;
}

export function EmptyState({ icon, title, description, action, compact, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center',
        compact ? 'py-8 px-4 gap-2' : 'py-14 px-6 gap-3',
        className
      )}
    >
      {icon && (
        <div className="w-10 h-10 rounded-xl bg-surface border border-border flex items-center justify-center text-muted-foreground">
          {icon}
        </div>
      )}
      <div className="space-y-1 max-w-xs">
        <p className="text-[13px] font-medium text-foreground">{title}</p>
        {description && <p className="text-xs text-muted-foreground leading-relaxed">{description}</p>}
      </div>
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

/* ------------------------------- ErrorBanner ------------------------------ */

export interface ErrorBannerProps {
  message: string;
  title?: string;
  onRetry?: () => void;
  onDismiss?: () => void;
  className?: string;
}

export function ErrorBanner({ message, title, onRetry, onDismiss, className }: ErrorBannerProps) {
  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-2.5 p-3 rounded-lg bg-destructive/10 border border-destructive/25 text-destructive text-xs',
        className
      )}
    >
      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0 space-y-0.5">
        {title && <p className="font-semibold text-destructive">{title}</p>}
        <p className="text-destructive/90 break-words leading-relaxed">{message}</p>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {onRetry && (
          <Button size="xs" variant="danger" onClick={onRetry}>
            Retry
          </Button>
        )}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss error"
            className="p-1 rounded hover:bg-destructive/15 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ LoadingState ------------------------------ */

export interface LoadingStateProps {
  label?: string;
  compact?: boolean;
  className?: string;
}

export function LoadingState({ label = 'Loading…', compact, className }: LoadingStateProps) {
  return (
    <div
      className={cn(
        'flex items-center justify-center gap-2 text-muted-foreground',
        compact ? 'py-6 text-xs' : 'py-12 text-[13px]',
        className
      )}
    >
      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
      <span>{label}</span>
    </div>
  );
}

/* ---------------------------------- Modal --------------------------------- */

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-lg',
  children,
  footer,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          'w-full rounded-xl border border-border bg-card shadow-2xl overflow-hidden flex flex-col max-h-[85vh]',
          maxWidthClass
        )}
      >
        {(title || subtitle) && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border">
            <div className="min-w-0">
              {title && <h3 className="text-sm font-semibold text-foreground truncate">{title}</h3>}
              {subtitle && <p className="text-xs text-muted-foreground truncate mt-0.5">{subtitle}</p>}
            </div>
            <IconButton label="Close modal" size="xs" onClick={onClose}>
              <X className="w-4 h-4" />
            </IconButton>
          </div>
        )}
        <div className="p-4 overflow-y-auto orca-scroll">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-border bg-surface/60">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/* -------------------------------- StatusDot ------------------------------- */

export type StatusDotKind = 'connected' | 'working' | 'question' | 'unread' | 'error' | 'idle' | 'ai';

const STATUS_DOT_COLORS: Record<StatusDotKind, string> = {
  connected: 'bg-success',
  working: 'bg-agent-working',
  question: 'bg-agent-question',
  unread: 'bg-unread',
  error: 'bg-destructive',
  idle: 'bg-muted-foreground/50',
  ai: 'bg-ai-action',
};

export interface StatusDotProps {
  kind: StatusDotKind;
  pulse?: boolean;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

export function StatusDot({ kind, pulse, size = 'sm', className }: StatusDotProps) {
  const dim = size === 'xs' ? 'w-1.5 h-1.5' : size === 'md' ? 'w-2.5 h-2.5' : 'w-2 h-2';
  return (
    <span
      className={cn(
        'inline-block rounded-full shrink-0',
        dim,
        STATUS_DOT_COLORS[kind],
        pulse && 'animate-orca-pulse',
        className
      )}
    />
  );
}
