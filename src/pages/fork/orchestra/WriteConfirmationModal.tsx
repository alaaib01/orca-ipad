import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileSearch,
  RefreshCw,
  Send,
  ShieldAlert,
  Unlock,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { Badge, Button, Modal, cn } from '@/components/ui';
import {
  buildOrchestraMutation,
  orchestraActionCopy,
  type OrchestraActionRequest,
  type OrchestraMutationDraft,
} from './actions';
import { extractErrorMessage, type OrchestraTerminal } from './types';

/* ---------------------- Two-Step Write Confirmation ---------------------- */

export interface WriteActionModalProps {
  request: OrchestraActionRequest | null;
  runId: string | null;
  coordinator: string;
  terminals: OrchestraTerminal[];
  busy: boolean;
  onClose: () => void;
  onConfirm: (draft: OrchestraMutationDraft) => Promise<void>;
}

export function WriteActionModal({
  request,
  runId,
  coordinator,
  terminals,
  busy,
  onClose,
  onConfirm,
}: WriteActionModalProps) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [draft, setDraft] = useState<OrchestraMutationDraft | null>(null);

  useEffect(() => {
    if (!request) {
      setValues({});
      setFieldError(null);
      setDraft(null);
      return;
    }
    const init: Record<string, string> = {};
    if (request.kind === 'message') {
      if (request.to) init.to = request.to;
      if (request.subject) init.subject = request.subject;
    } else if (request.kind === 'gate' && request.initialResolution) {
      init.resolution = request.initialResolution;
    }
    setValues(init);
    setFieldError(null);
    setDraft(null);
  }, [request]);

  if (!request) return null;

  const copy = orchestraActionCopy(request);
  const availableTargets = terminals.filter((t) =>
    request.kind === 'dispatch' ? t.handle !== coordinator : true
  );

  const handleReview = () => {
    const built = buildOrchestraMutation(request, values, { runId, coordinator });
    if (!built.ok) {
      setFieldError(built.error);
      return;
    }
    setFieldError(null);
    setDraft(built.draft);
  };

  return (
    <Modal
      open={Boolean(request)}
      onClose={busy ? () => {} : onClose}
      title={draft ? `Confirm: ${draft.label}` : copy.title}
      subtitle={
        draft
          ? 'Review exact server RPC payload before executing'
          : `Coordinator: ${coordinator || 'Not selected'}`
      }
      maxWidthClass="max-w-xl"
      footer={
        draft ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setDraft(null)}
              icon={<ArrowLeft className="w-3.5 h-3.5" />}
            >
              Back
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={busy}
              onClick={() => void onConfirm(draft)}
              icon={<Send className="w-3.5 h-3.5" />}
            >
              Confirm & Execute
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!coordinator.trim()}
              onClick={handleReview}
            >
              Preview Payload
            </Button>
          </>
        )
      }
    >
      {draft ? (
        <div className="space-y-3.5">
          <p className="text-xs text-muted-foreground whitespace-pre-wrap leading-relaxed">
            {draft.description}
          </p>
          <div className="rounded-xl border border-border bg-surface/60 overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border bg-card/60">
              <span className="text-[11px] font-semibold text-foreground">RPC Method</span>
              <Badge variant="ai" className="font-mono">
                {draft.method}
              </Badge>
            </div>
            <pre className="p-3 text-[11px] font-mono text-foreground/90 whitespace-pre-wrap break-all overflow-x-auto orca-scroll max-h-64">
              {JSON.stringify(draft.params, null, 2)}
            </pre>
          </div>
          <div className="flex items-start gap-2 rounded-lg bg-warning/10 border border-warning/25 px-3 py-2 text-[11.5px] text-warning">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              This sends a live write mutation to the Nexora server. Failed writes are never
              automatically retried.
            </span>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground whitespace-pre-wrap leading-relaxed">
            {copy.description}
          </p>

          {!coordinator.trim() && (
            <div className="flex items-start gap-2 rounded-lg bg-destructive/10 border border-destructive/25 px-3 py-2 text-xs text-destructive">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Select a live coordinator terminal in the Runs sidebar footer before submitting
                server writes.
              </span>
            </div>
          )}

          {request.kind === 'gate' && request.options.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-[11px] font-medium text-muted-foreground">
                Quick-fill suggested options
              </span>
              <div className="flex flex-wrap gap-1.5">
                {request.options.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setValues((v) => ({ ...v, resolution: opt }))}
                    className={cn(
                      'px-2.5 py-1 rounded-full text-xs border transition-colors cursor-pointer',
                      values.resolution === opt
                        ? 'bg-primary text-primary-foreground border-transparent'
                        : 'bg-surface text-foreground border-border hover:bg-muted'
                    )}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {(request.kind === 'dispatch' || request.kind === 'message') &&
            availableTargets.length > 0 && (
              <div className="space-y-1.5">
                <span className="text-[11px] font-medium text-muted-foreground">
                  Quick-pick live terminal
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {availableTargets.slice(0, 8).map((term) => (
                    <button
                      key={term.handle}
                      type="button"
                      onClick={() => setValues((v) => ({ ...v, to: term.handle }))}
                      className={cn(
                        'px-2 py-1 rounded-lg text-[11px] border transition-colors cursor-pointer font-mono',
                        values.to === term.handle
                          ? 'bg-primary text-primary-foreground border-transparent'
                          : 'bg-surface text-foreground border-border hover:bg-muted'
                      )}
                      title={`${term.title}${term.branch ? ` (${term.branch})` : ''}`}
                    >
                      {term.title} · {term.handle}
                    </button>
                  ))}
                </div>
              </div>
            )}

          {copy.fields.map((field) => (
            <div key={field.name} className="space-y-1.5">
              <label className="flex items-center justify-between text-xs font-medium text-foreground">
                <span>{field.label}</span>
                {field.optional && (
                  <span className="text-[10.5px] text-muted-foreground font-normal">Optional</span>
                )}
              </label>
              {field.multiline ? (
                <textarea
                  rows={3}
                  value={values[field.name] ?? ''}
                  onChange={(e) =>
                    setValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                  }
                  placeholder={field.placeholder}
                  className="w-full rounded-lg bg-input border border-border px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 resize-y"
                />
              ) : (
                <input
                  value={values[field.name] ?? ''}
                  onChange={(e) =>
                    setValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                  }
                  placeholder={field.placeholder}
                  className="w-full rounded-lg bg-input border border-border px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                />
              )}
              {field.hint && (
                <p className="text-[11px] text-muted-foreground leading-relaxed">{field.hint}</p>
              )}
            </div>
          ))}

          {fieldError && (
            <p className="text-xs text-destructive bg-destructive/10 border border-destructive/25 rounded-lg px-3 py-2">
              {fieldError}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

/* ---------------------------- Receipt Inspector --------------------------- */

export interface ReceiptInspectorBannerProps {
  mutationError: string;
  initialRequestId: string;
  loading: boolean;
  busy: boolean;
  onRefresh: () => void;
  onUnlock: () => void;
}

export function ReceiptInspectorBanner({
  mutationError,
  initialRequestId,
  loading,
  busy,
  onRefresh,
  onUnlock,
}: ReceiptInspectorBannerProps) {
  const [reqId, setReqId] = useState(initialRequestId);
  const [inspecting, setInspecting] = useState(false);
  const [receipt, setReceipt] = useState<unknown>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  useEffect(() => {
    setReqId(initialRequestId);
    setReceipt(null);
    setReceiptError(null);
  }, [initialRequestId]);

  const handleInspect = async () => {
    const trimmed = reqId.trim();
    if (!trimmed) return;
    setInspecting(true);
    setReceiptError(null);
    try {
      const res = await forkApi.orchestra.rpc('orchestration.requestShow', { request: trimmed }, false);
      setReceipt(res.result);
    } catch (err) {
      setReceiptError(extractErrorMessage(err, 'Failed to read request receipt'));
    } finally {
      setInspecting(false);
    }
  };

  return (
    <div
      role="alert"
      className="rounded-xl border border-destructive/35 bg-destructive/8 p-4 space-y-3 text-xs"
    >
      <div className="flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-semibold text-destructive">
            Write request failed or outcome unconfirmed — write operations paused
          </p>
          <p className="text-destructive/90 break-words">{mutationError}</p>
          <p className="text-muted-foreground">
            The server may have already applied this mutation. Inspect the receipt and refresh state
            before unlocking writes.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <input
          value={reqId}
          onChange={(e) => setReqId(e.target.value)}
          placeholder="Request ID for orchestration.requestShow…"
          className="flex-1 min-w-[200px] rounded-lg bg-input border border-border px-2.5 py-1.5 text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
        <Button
          size="xs"
          variant="secondary"
          loading={inspecting}
          disabled={!reqId.trim()}
          onClick={() => void handleInspect()}
          icon={<FileSearch className="w-3.5 h-3.5" />}
        >
          Inspect Receipt
        </Button>
      </div>

      {receiptError && <p className="text-destructive text-[11px]">{receiptError}</p>}

      {receipt !== null && (
        <div className="rounded-lg border border-border bg-card/80 overflow-hidden">
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 border-b border-border text-[11px] font-medium text-foreground">
            <CheckCircle2 className="w-3.5 h-3.5 text-success" />
            <span>Receipt ({reqId})</span>
          </div>
          <pre className="p-2.5 text-[11px] font-mono text-foreground/90 whitespace-pre-wrap break-all max-h-48 overflow-auto orca-scroll">
            {JSON.stringify(receipt, null, 2)}
          </pre>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="xs"
          variant="secondary"
          disabled={loading}
          onClick={onRefresh}
          icon={<RefreshCw className={cn('w-3 h-3', loading && 'animate-spin')} />}
        >
          Refresh & Inspect State
        </Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={busy || loading}
          onClick={onUnlock}
          icon={<Unlock className="w-3 h-3" />}
        >
          I have checked; unlock writes
        </Button>
      </div>
    </div>
  );
}
