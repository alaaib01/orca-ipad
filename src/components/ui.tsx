import React, { useEffect, useId, useRef } from 'react';
import { AlertCircle, Loader2, X } from 'lucide-react';
import {
  isTopModal,
  modalKeyAction,
  pushModal,
  shouldCloseOnBackdrop,
  takePendingReturnFocus,
} from './modalStack';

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
    'bg-primary text-primary-foreground border border-transparent [box-shadow:var(--shadow-button),inset_0_1px_0_rgba(255,255,255,0.22)] dark:[box-shadow:var(--shadow-button),inset_0_1px_0_rgba(255,255,255,0.45)] hover:opacity-92 active:opacity-85',
  secondary:
    'bg-surface text-foreground border border-border [box-shadow:var(--shadow-button),var(--highlight-rim)] hover:bg-muted active:bg-muted',
  outline:
    'bg-transparent text-foreground border border-border hover-surface',
  ghost:
    'bg-transparent text-muted-foreground border border-transparent hover-surface hover-text-fg',
  danger:
    'bg-destructive/12 text-destructive border border-destructive/28 hover:bg-destructive/20 active:bg-destructive/25',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-[11.5px] gap-1.5 rounded-[7px]',
  sm: 'h-8 px-3 text-xs gap-1.5 rounded-[8px]',
  md: 'h-9 px-3.5 text-[13px] gap-1.5 rounded-[10px]',
  touch: 'min-h-[44px] px-4 text-sm gap-2 rounded-[11px]',
};

/* Optical alignment: 2px tighter leading padding when an icon precedes text */
const BUTTON_SIZES_WITH_ICON: Record<ButtonSize, string> = {
  xs: 'h-7 ps-2 pe-2.5 text-[11.5px] gap-1.5 rounded-[7px]',
  sm: 'h-8 ps-2.5 pe-3 text-xs gap-1.5 rounded-[8px]',
  md: 'h-9 ps-3 pe-3.5 text-[13px] gap-1.5 rounded-[10px]',
  touch: 'min-h-[44px] ps-3.5 pe-4 text-sm gap-2 rounded-[11px]',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'secondary', size = 'sm', loading, icon, disabled, children, ...props }, ref) => {
    const hasLeadingIcon = Boolean(loading || icon);
    const hasText = children !== undefined && children !== null && children !== false;
    return (
      <button
        ref={ref}
        type={props.type ?? 'button'}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={cn(
          'inline-flex items-center justify-center font-medium whitespace-nowrap select-none cursor-pointer transition-[background-color,color,border-color,opacity,transform] duration-150 active:scale-[0.985] disabled:opacity-45 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/45',
          BUTTON_VARIANTS[variant],
          hasLeadingIcon && hasText ? BUTTON_SIZES_WITH_ICON[size] : BUTTON_SIZES[size],
          className
        )}
        {...props}
      >
        {loading ? (
          <Loader2 aria-hidden className="w-3.5 h-3.5 animate-spin shrink-0 motion-reduce:animate-none" />
        ) : icon ? (
          <span className="shrink-0 flex items-center">{icon}</span>
        ) : null}
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';

/* ------------------------------- IconButton ------------------------------- */

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'touch';
  label: string;
}

const ICON_BUTTON_SIZES = {
  xs: 'h-7 w-7 rounded-[7px]',
  sm: 'h-8 w-8 rounded-[8px]',
  md: 'h-9 w-9 rounded-[10px]',
  touch: 'h-11 w-11 rounded-[11px]',
};

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ className, active, size = 'sm', label, children, ...props }, ref) => (
    <button
      ref={ref}
      type={props.type ?? 'button'}
      aria-label={label}
      title={props.title ?? label}
      className={cn(
        'inline-flex items-center justify-center shrink-0 select-none cursor-pointer transition-[background-color,color,border-color,transform] duration-150 active:scale-[0.96] disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        active
          ? 'bg-surface text-foreground border border-border [box-shadow:var(--highlight-rim)]'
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
  neutral: 'bg-surface text-muted-foreground border-border',
  success: 'bg-success/12 text-success-text border-success/25',
  warning: 'bg-warning/12 text-warning-text border-warning/25',
  danger: 'bg-destructive/12 text-destructive border-destructive/25',
  ai: 'bg-ai-action/14 text-ai-action border-ai-action/25',
  unread: 'bg-unread/12 text-unread border-unread/25',
  outline: 'bg-transparent text-muted-foreground border-border',
};

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge({ className, variant = 'neutral', ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-2 py-0.5 text-[10.5px] leading-tight font-medium rounded-full border whitespace-nowrap tracking-tight',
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
        'inline-flex items-center p-[3px] bg-surface/90 border border-border',
        size === 'sm' ? 'rounded-[10px]' : 'rounded-[12px]',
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
              'inline-flex items-center justify-center gap-1.5 font-medium transition-[background-color,color,box-shadow,transform] duration-150 cursor-pointer select-none whitespace-nowrap active:scale-[0.985]',
              fullWidth && 'flex-1',
              size === 'sm' ? 'h-7 px-2.5 text-xs rounded-[7px]' : 'h-9 px-3.5 text-[13px] rounded-[9px]',
              active
                ? 'bg-card text-foreground border border-transparent [box-shadow:var(--shadow-card),var(--highlight-rim)]'
                : 'text-muted-foreground border border-transparent hover-text-fg'
            )}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {opt.badge !== undefined && (
              <span className="text-[10px] px-1.5 py-px rounded-full bg-muted text-muted-foreground orca-tabular">
                {opt.badge}
              </span>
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
        'flex items-center justify-between gap-2 h-10 px-3 border-b border-border bg-sidebar/85 shrink-0',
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
        compact ? 'py-8 px-4 gap-2.5' : 'py-14 px-6 gap-3.5',
        className
      )}
    >
      {icon && (
        <div
          className={cn(
            'flex items-center justify-center text-muted-foreground orca-card',
            compact ? 'w-10 h-10 rounded-[11px]' : 'w-12 h-12 rounded-[13px]'
          )}
        >
          {icon}
        </div>
      )}
      <div className="space-y-1 max-w-xs">
        <p className={cn('font-semibold tracking-tight text-foreground', compact ? 'text-[12.5px]' : 'text-sm')}>
          {title}
        </p>
        {description && (
          <p className="text-xs text-muted-foreground leading-relaxed">{description}</p>
        )}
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
        'flex items-start gap-2.5 p-3 rounded-[11px] bg-destructive/10 border border-destructive/25 text-destructive text-xs',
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
            className="p-1 rounded-md hover:bg-destructive/15 cursor-pointer transition-colors"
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
      role="status"
      aria-live="polite"
      className={cn(
        'flex items-center justify-center gap-2.5 text-muted-foreground',
        compact ? 'py-6 text-xs' : 'py-12 text-[13px]',
        className
      )}
    >
      <Loader2 aria-hidden className="w-4 h-4 animate-spin shrink-0 motion-reduce:animate-none" />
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
  /** While true the backdrop, Escape and the close button do nothing (e.g. a save is running). */
  blockClose?: boolean;
  /** Element to focus when the modal closes, instead of the one focused at open (e.g. a menu's trigger). */
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}

const FOCUSABLE_SELECTOR =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-lg',
  children,
  footer,
  blockClose = false,
  returnFocusRef,
}: ModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const downOnBackdropRef = useRef<boolean | null>(null);

  // Keep the latest onClose without re-running the focus effect on every parent render.
  const onCloseRef = useRef(onClose);
  const blockCloseRef = useRef(blockClose);
  useEffect(() => {
    onCloseRef.current = onClose;
    blockCloseRef.current = blockClose;
  });
  const requestClose = () => {
    if (!blockClose) onClose();
  };

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      takePendingReturnFocus() ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const raf = requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (!dialog.contains(document.activeElement)) {
        dialog.focus();
      }
    });
    const modalId = Symbol('modal');
    const popModal = pushModal(modalId);
    const onKey = (e: KeyboardEvent) => {
      const action = modalKeyAction({
        isTop: isTopModal(modalId),
        key: e.key,
        blockClose: blockCloseRef.current,
      });
      if (action === 'close') {
        onCloseRef.current();
        return;
      }
      if (action !== 'trap-tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement
      );
      if (items.length === 0) {
        e.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!dialog.contains(active) || active === dialog) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      popModal();
      window.removeEventListener('keydown', onKey);
      (returnFocusRef?.current ?? previousFocusRef.current)?.focus();
    };
    // returnFocusRef is a stable ref object read at close time.
  }, [open, returnFocusRef]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-[6px] animate-orca-fade"
      onPointerDown={(e) => {
        downOnBackdropRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const down = downOnBackdropRef.current;
        downOnBackdropRef.current = null;
        if (shouldCloseOnBackdrop({ downOnBackdrop: down, clickTarget: e.target, backdrop: e.currentTarget })) {
          requestClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        className={cn(
          'w-full rounded-2xl orca-modal overflow-hidden flex flex-col max-h-[85vh] animate-orca-in focus:outline-none',
          maxWidthClass
        )}
      >
        {(title || subtitle) && (
          <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-border bg-sidebar/40">
            <div className="min-w-0">
              {title && (
                <h3 id={titleId} className="text-[14px] font-semibold tracking-tight text-foreground truncate">
                  {title}
                </h3>
              )}
              {subtitle && <p className="text-xs text-muted-foreground truncate mt-0.5">{subtitle}</p>}
            </div>
            <IconButton
              label="Close modal"
              size="xs"
              className="pointer-coarse:h-11 pointer-coarse:w-11"
              disabled={blockClose}
              onClick={requestClose}
            >
              <X className="w-4 h-4" />
            </IconButton>
          </div>
        )}
        <div className="p-5 overflow-y-auto orca-scroll overscroll-contain">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-border bg-sidebar/50">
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
