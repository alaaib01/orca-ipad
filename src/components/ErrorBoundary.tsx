import React from 'react';
import { AlertTriangle, RotateCcw, TerminalSquare } from 'lucide-react';
import { Button } from './ui';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string | number | null;
  title?: string;
  onResetToHome?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  showDetails: boolean;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
    showDetails: false,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[Orca ErrorBoundary]', error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (
      this.state.hasError &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.setState({ hasError: false, error: null, showDetails: false });
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null, showDetails: false });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const message =
      this.state.error?.message || 'An unexpected rendering error occurred.';

    return (
      <div className="h-full w-full flex items-center justify-center p-6 bg-background text-foreground">
        <div className="max-w-md w-full orca-card rounded-2xl p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-destructive/12 border border-destructive/25 text-destructive flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <h2 className="text-sm font-semibold text-foreground">
                {this.props.title ?? 'This view encountered an error'}
              </h2>
              <p className="text-xs text-muted-foreground break-words leading-relaxed">
                {message}
              </p>
            </div>
          </div>

          {this.state.error?.stack && (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() =>
                  this.setState((s) => ({ showDetails: !s.showDetails }))
                }
                className="text-[11px] font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                {this.state.showDetails ? 'Hide details' : 'Show technical details'}
              </button>
              {this.state.showDetails && (
                <pre className="p-2.5 rounded-lg bg-surface border border-border text-[10px] font-mono text-muted-foreground overflow-x-auto max-h-40 whitespace-pre-wrap break-all">
                  {this.state.error.stack}
                </pre>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
            <Button
              size="sm"
              variant="primary"
              icon={<RotateCcw className="w-3.5 h-3.5" />}
              onClick={this.handleRetry}
            >
              Retry
            </Button>
            {this.props.onResetToHome && (
              <Button
                size="sm"
                variant="secondary"
                icon={<TerminalSquare className="w-3.5 h-3.5" />}
                onClick={() => {
                  this.handleRetry();
                  this.props.onResetToHome?.();
                }}
              >
                Back to Workbench
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
