import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Bot,
  Check,
  ChevronDown,
  Cpu,
  FileCheck2,
  Gauge,
  Hammer,
  Loader2,
  Lock,
  Map as MapIcon,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  X
} from 'lucide-react'
import type { AgentSessionModelOption } from '@/rpc'
import {
  getChatPermissionChoicesForProvider,
  deriveEffortState,
  getEffortsForModel,
  getProviderMeta,
  getTerminalPermissionChoicesForProvider,
  providerSupportsInteractionMode,
  useAiCatalog,
  type AiProviderInfo,
  type OrcaPermissionChoice
} from '@/state'
import { nativeBridge } from '@/native/bridge'
import { cn } from './ui'

/* ============================================================================
 * Portaled Anchored Popover Helper (prevents overflow-x-auto clipping!)
 * ========================================================================== */

function useAnchoredRect(
  open: boolean,
  anchorRef: React.RefObject<HTMLElement | null>,
  panelWidth: number,
  estimatedHeight: number
) {
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null)

  useLayoutEffect(() => {
    if (!open || !anchorRef.current) {
      setPos(null)
      return
    }
    const update = () => {
      const el = anchorRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const vw = window.innerWidth
      const vh = window.innerHeight
      const margin = 10
      const w = Math.min(panelWidth, vw - margin * 2)

      let left = rect.left
      if (left + w > vw - margin) {
        left = Math.max(margin, rect.right - w)
      }
      if (left < margin) left = margin

      const spaceBelow = vh - rect.bottom - margin
      const spaceAbove = rect.top - margin
      let top = rect.bottom + 6
      if (spaceBelow < estimatedHeight && spaceAbove > spaceBelow) {
        top = Math.max(margin, rect.top - Math.min(estimatedHeight, spaceAbove) - 6)
      }
      setPos({ top, left, width: w })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open, anchorRef, panelWidth, estimatedHeight])

  return pos
}

function useDismissPopover(
  open: boolean,
  onClose: () => void,
  anchorRef: React.RefObject<HTMLElement | null>,
  panelRef: React.RefObject<HTMLElement | null>
) {
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (anchorRef.current?.contains(target)) return
      if (panelRef.current?.contains(target)) return
      onClose()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open, onClose, anchorRef, panelRef])
}

/* ============================================================================
 * 1. AiProviderModelPicker — Connected Providers + Live Available Models
 * ========================================================================== */

export interface AiProviderModelPickerProps {
  providerId: string
  onProviderChange?: (providerId: string) => void
  providerLocked?: boolean
  providerLockedReason?: string
  model?: string
  onModelChange?: (modelId: string) => void
  /** Optional integrated Reasoning Effort slider inside the popover footer */
  effort?: string
  onEffortChange?: (effort: string) => void
  effortChoices?: AiEffortChoice[]
  includeDefaultEffort?: boolean
  surface?: 'chat' | 'terminal'
  showProviderList?: boolean
  showModelPicker?: boolean
  allowHostDefaultModel?: boolean
  hostDefaultModelLabel?: string
  modelsOverride?: AgentSessionModelOption[]
  providersOverride?: AiProviderInfo[]
  filterProviders?: (provider: AiProviderInfo) => boolean
  modelFilter?: (model: AgentSessionModelOption) => boolean
  worktreeSelector?: string
  worktreeId?: string
  sessionId?: string
  variant?: 'toolbar' | 'field' | 'compact'
  disabled?: boolean
  className?: string
  placeholder?: string
}

export function AiProviderModelPicker({
  providerId,
  onProviderChange,
  providerLocked = false,
  providerLockedReason = 'Provider is locked for an active thread — switch models anytime.',
  model = '',
  onModelChange,
  effort,
  onEffortChange,
  effortChoices,
  includeDefaultEffort = false,
  surface = 'chat',
  showProviderList = true,
  showModelPicker = true,
  allowHostDefaultModel = true,
  hostDefaultModelLabel = 'Host default',
  modelsOverride,
  providersOverride,
  filterProviders,
  modelFilter,
  worktreeSelector,
  worktreeId,
  sessionId,
  variant = 'toolbar',
  disabled = false,
  className,
  placeholder
}: AiProviderModelPickerProps) {
  const [open, setOpen] = useState(false)
  const [modelSearch, setModelSearch] = useState('')
  const anchorRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  const catalog = useAiCatalog({
    activeProvider: providerId,
    selectedModel: model || undefined,
    sessionId,
    worktreeSelector,
    worktreeId,
    enabled: !providersOverride
  })

  const rawProviders = providersOverride ?? catalog.providers
  const providers = useMemo(() => {
    // Disabled providers stay listed (greyed, with a reason) so users see why they are missing.
    const filtered = filterProviders ? rawProviders.filter(filterProviders) : rawProviders
    if (providerId && !filtered.some((p) => p.id === providerId)) {
      const meta = getProviderMeta(providerId)
      return [
        {
          id: providerId,
          label: meta.label,
          shortLabel: meta.shortLabel,
          color: meta.color,
          connected: false,
          installed: true,
          chatSupported: true,
          disabled: false
        },
        ...filtered
      ]
    }
    return filtered
  }, [rawProviders, filterProviders, providerId])

  const activeProvider = useMemo(
    () => providers.find((p) => p.id === providerId),
    [providers, providerId]
  )
  const activeMeta = useMemo(() => getProviderMeta(providerId || 'claude'), [providerId])
  const providerCatalogState = catalog.catalogByProvider[providerId]

  const rawModels = useMemo(() => {
    const source =
      modelsOverride && modelsOverride.length > 0
        ? modelsOverride
        : (catalog.modelsByProvider[providerId] ?? [])
    return source.filter((m) => {
      if (!m?.id) return false
      if (/(^|[-_:\s/])fast($|[\s)\]])/i.test(m.id) || /\bfast\b/i.test(m.label || '')) {
        return false
      }
      return true
    })
  }, [modelsOverride, catalog.modelsByProvider, providerId])

  const availableModels = useMemo(() => {
    const base = modelFilter ? rawModels.filter(modelFilter) : rawModels
    const q = modelSearch.trim().toLowerCase()
    if (!q) return base
    return base.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        (m.label?.toLowerCase().includes(q) ?? false) ||
        (m.description?.toLowerCase().includes(q) ?? false)
    )
  }, [rawModels, modelFilter, modelSearch])

  const selectedModelObj = useMemo(
    () => rawModels.find((m) => m.id === model) ?? rawModels.find((m) => m.isDefault),
    [rawModels, model]
  )

  const effortState = useMemo(
    () => deriveEffortState(selectedModelObj, surface),
    [selectedModelObj, surface]
  )
  const resolvedEffortChoices = useMemo<AiEffortChoice[]>(
    () => (effortChoices !== undefined ? effortChoices : effortState.choices),
    [effortChoices, effortState]
  )

  // Keyboard navigation over the (filtered) model rows; index 0 may be the host-default row.
  const [activeIdx, setActiveIdx] = useState(0)
  const showHostDefaultRow = allowHostDefaultModel && !modelSearch.trim()
  const rowCount = availableModels.length + (showHostDefaultRow ? 1 : 0)
  useEffect(() => {
    const selIdx = availableModels.findIndex((m) => m.id === model)
    setActiveIdx(selIdx >= 0 ? selIdx + (showHostDefaultRow ? 1 : 0) : 0)
  }, [availableModels, model, showHostDefaultRow, open])

  const effortShortBadge = useMemo(() => {
    if (!onEffortChange) return ''
    if (resolvedEffortChoices.length === 0) return ''
    const matched = resolvedEffortChoices.find((c) => c.id === effort)
    const key = matched?.id ?? effort ?? effortState.defaultEffort ?? ''
    if (!key) return includeDefaultEffort ? 'Auto' : ''
    return SHORT_EFFORT_LABELS[key] ?? matched?.label ?? key
  }, [onEffortChange, resolvedEffortChoices, effort, includeDefaultEffort, effortState])

  const connectedCount = useMemo(
    () => providers.filter((p) => (p.connected || p.installed) && !p.disabled).length,
    [providers]
  )

  const isLoadingCurrentModels =
    Boolean(catalog.loadingModels[providerId]) || Boolean(providerCatalogState?.listingInProgress)
  const dualPane = showProviderList && showModelPicker
  const pos = useAnchoredRect(open, anchorRef, dualPane ? 540 : 330, onEffortChange ? 450 : 360)
  useDismissPopover(open, () => setOpen(false), anchorRef, panelRef)

  useEffect(() => {
    if (!open) {
      setModelSearch('')
      return
    }
    if (!providersOverride) {
      void catalog.ensureModels(providerId, { worktreeSelector, sessionId })
    }
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus()
    }, 35)
    return () => window.clearTimeout(timer)
  }, [open, providerId, worktreeSelector, sessionId, providersOverride])

  const triggerHeight =
    variant === 'compact'
      ? 'h-9 px-2 text-[10.5px]'
      : variant === 'field'
        ? 'h-10 px-3 text-xs w-full'
        : 'h-9 px-2.5 text-xs'

  const modelDisplayLabel = selectedModelObj?.label || model || (showModelPicker ? hostDefaultModelLabel : '')

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        disabled={disabled}
        onClick={() => {
          nativeBridge.haptic('light')
          setOpen((v) => !v)
        }}
        className={cn(
          'inline-flex items-center justify-between gap-1.5 rounded-[8px] border transition-all cursor-pointer select-none',
          open
            ? 'bg-card border-foreground/45 ring-2 ring-ring/25 text-foreground'
            : 'bg-card border-border text-foreground hover:border-foreground/30 hover:bg-surface/80',
          'disabled:opacity-55 disabled:cursor-not-allowed',
          triggerHeight,
          className
        )}
        title={
          showModelPicker
            ? `${activeProvider?.label ?? activeMeta.label}${modelDisplayLabel ? ` · ${modelDisplayLabel}` : ''}`
            : activeProvider?.label ?? activeMeta.label
        }
      >
        <span className="flex items-center gap-1.5 min-w-0 truncate">
          <span
            className="w-2 h-2 rounded-full shrink-0 ring-2 ring-background"
            style={{
              backgroundColor: activeProvider?.connected
                ? '#22c55e'
                : activeProvider?.color ?? activeMeta.color
            }}
          />
          {showProviderList && (
            <span className="font-semibold shrink-0">
              {variant === 'compact'
                ? activeProvider?.shortLabel ?? activeMeta.shortLabel
                : activeProvider?.label ?? activeMeta.label}
            </span>
          )}
          {showProviderList && showModelPicker && (
            <span className="text-muted-foreground/60 shrink-0">·</span>
          )}
          {showModelPicker && (
            <span className="font-mono text-[11px] text-muted-foreground truncate min-w-[3.5rem] max-w-[165px]">
              {modelDisplayLabel || placeholder || hostDefaultModelLabel}
            </span>
          )}
          {effortShortBadge && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-px rounded-md bg-ai-action/12 text-ai-action font-mono text-[10px] font-semibold shrink-0">
              <Gauge className="w-2.5 h-2.5" />
              {effortShortBadge}
            </span>
          )}
        </span>
        <ChevronDown
          className={cn(
            'w-3 h-3 text-muted-foreground shrink-0 transition-transform',
            open && 'rotate-180 text-foreground'
          )}
        />
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={panelRef}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              width: pos.width,
              zIndex: 9999
            }}
            className="rounded-[14px] orca-popover border border-border shadow-2xl overflow-hidden animate-orca-in"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border/80 bg-sidebar/80">
              <div className="flex items-center gap-2 min-w-0">
                <Cpu className="w-3.5 h-3.5 text-ai-action shrink-0" />
                <span className="text-xs font-semibold text-foreground truncate">
                  {dualPane
                    ? onEffortChange
                      ? 'Provider, Model & Effort'
                      : 'AI Provider & Model'
                    : showProviderList
                      ? 'Connected AI Providers'
                      : `${activeProvider?.label ?? activeMeta.label} Models`}
                </span>
                {showProviderList && (
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-success/15 text-success border border-success/25 shrink-0">
                    {connectedCount} ready
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {!providersOverride && (
                  <button
                    type="button"
                    onClick={() => {
                      void catalog.refreshProviders({ forceRefresh: true, worktreeId })
                      void catalog.ensureModels(providerId, {
                        worktreeSelector,
                        sessionId,
                        force: true
                      })
                    }}
                    title="Refresh connected providers & models from host"
                    className="w-6 h-6 rounded-[7px] flex items-center justify-center text-muted-foreground hover:text-foreground hover-surface cursor-pointer"
                  >
                    <RefreshCw
                      className={cn(
                        'w-3 h-3',
                        (catalog.loadingProviders || isLoadingCurrentModels) && 'animate-spin'
                      )}
                    />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close picker"
                  className="w-6 h-6 rounded-[7px] flex items-center justify-center text-muted-foreground hover:text-foreground hover-surface cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div
              className={cn(
                'grid max-h-[340px]',
                dualPane ? 'grid-cols-1 sm:grid-cols-[205px_1fr]' : 'grid-cols-1'
              )}
            >
              {/* Left Pane: Connected Providers */}
              {showProviderList && (
                <div
                  className={cn(
                    'overflow-y-auto orca-scroll p-2 space-y-1 max-h-[330px]',
                    dualPane && 'border-b sm:border-b-0 sm:border-r border-border/70 bg-surface/35'
                  )}
                >
                  <div className="px-1.5 pb-1 flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Providers
                    </span>
                    {providerLocked && (
                      <span
                        className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground"
                        title={providerLockedReason}
                      >
                        <Lock className="w-2.5 h-2.5" />
                        Locked
                      </span>
                    )}
                  </div>

                  {providers.map((p) => {
                    const isSelected = p.id === providerId
                    const isLockedOut = providerLocked && !isSelected
                    const isDisabled = p.disabled || isLockedOut
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => {
                          if (isDisabled) return
                          nativeBridge.haptic('light')
                          onProviderChange?.(p.id)
                          if (!providersOverride) {
                            void catalog.ensureModels(p.id, { worktreeSelector })
                          }
                          if (!showModelPicker) setOpen(false)
                        }}
                        className={cn(
                          'w-full min-h-[44px] flex items-center gap-2 px-2 py-1.5 rounded-[9px] text-left transition-all border',
                          isSelected
                            ? 'bg-card border-foreground/35 text-foreground shadow-xs'
                            : 'border-transparent text-foreground/90 hover:bg-surface/90 cursor-pointer',
                          isDisabled && 'opacity-45 cursor-not-allowed hover:bg-transparent'
                        )}
                      >
                        <span
                          className="w-6 h-6 rounded-[7px] flex items-center justify-center shrink-0 relative border border-border/70 bg-card"
                          style={{ color: p.color }}
                        >
                          <Bot className="w-3.5 h-3.5" />
                          {(p.connected || p.installed) && !p.disabled && (
                            <span
                              className={cn(
                                'absolute -right-0.5 -bottom-0.5 w-2 h-2 rounded-full border border-card',
                                p.connected ? 'bg-success' : 'bg-sky-500'
                              )}
                              title={p.connected ? 'Account connected' : 'CLI installed'}
                            />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1 min-w-0">
                            <span className="text-xs font-medium truncate">{p.label}</span>
                            {p.plan && (
                              <span className="text-[9px] font-semibold uppercase px-1 py-px rounded bg-surface border border-border text-muted-foreground shrink-0">
                                {p.plan}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-muted-foreground truncate">
                            {p.disabled
                              ? 'Disabled in host settings'
                              : isLockedOut
                                ? 'Locked for this thread'
                                : p.accountLabel
                                  ? p.accountLabel
                                  : p.connected
                                    ? 'Connected'
                                    : p.installed
                                      ? 'Installed CLI'
                                      : 'Not detected on host'}
                          </div>
                        </div>
                        {isSelected && <Check className="w-3.5 h-3.5 text-ai-action shrink-0" />}
                      </button>
                    )
                  })}
                </div>
              )}

              {/* Right Pane: Available Models */}
              {showModelPicker && (
                <div className="flex flex-col min-h-0 max-h-[330px]">
                  <div className="p-2 border-b border-border/60 shrink-0">
                    <div className="relative flex items-center">
                      <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 pointer-events-none" />
                      <input
                        ref={searchInputRef}
                        type="text"
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault()
                            setOpen(false)
                            anchorRef.current?.focus()
                          } else if (e.key === 'ArrowDown' && rowCount > 0) {
                            e.preventDefault()
                            setActiveIdx((i) => (i + 1) % rowCount)
                          } else if (e.key === 'ArrowUp' && rowCount > 0) {
                            e.preventDefault()
                            setActiveIdx((i) => (i - 1 + rowCount) % rowCount)
                          } else if (e.key === 'Enter') {
                            e.preventDefault()
                            const modelIdx = activeIdx - (showHostDefaultRow ? 1 : 0)
                            if (showHostDefaultRow && activeIdx === 0) {
                              onModelChange?.('')
                              setOpen(false)
                            } else if (availableModels[modelIdx]) {
                              onModelChange?.(availableModels[modelIdx].id)
                              if (!onEffortChange) setOpen(false)
                            } else if (modelSearch.trim()) {
                              onModelChange?.(modelSearch.trim())
                              setOpen(false)
                            }
                          }
                        }}
                        role="combobox"
                        aria-expanded
                        aria-controls="orca-model-list"
                        placeholder={`Search ${activeProvider?.label ?? activeMeta.label} models…`}
                        className="w-full h-9 pl-7 pr-9 rounded-[8px] bg-surface border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
                      />
                      {modelSearch && (
                        <button
                          type="button"
                          onClick={() => setModelSearch('')}
                          aria-label="Clear search"
                          className="absolute right-0 w-9 h-9 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div
                    id="orca-model-list"
                    role="listbox"
                    className="flex-1 overflow-y-auto orca-scroll p-2 space-y-1"
                  >
                    {showHostDefaultRow && (
                      <button
                        type="button"
                        onClick={() => {
                          nativeBridge.haptic('light')
                          onModelChange?.('')
                          setOpen(false)
                        }}
                        className={cn(
                          'w-full min-h-[44px] flex items-center justify-between gap-2 px-2.5 py-2 rounded-[9px] text-left transition-colors cursor-pointer border',
                          !model
                            ? 'bg-ai-action/12 border-ai-action/35 text-foreground'
                            : 'border-transparent hover:bg-surface/90 text-foreground',
                          activeIdx === 0 && !!model && 'bg-surface'
                        )}
                        role="option"
                        aria-selected={!model}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium">{hostDefaultModelLabel}</div>
                          <div className="text-[10px] text-muted-foreground">
                            Use {activeProvider?.label ?? activeMeta.label}&apos;s default model on host
                          </div>
                        </div>
                        {!model && <Check className="w-3.5 h-3.5 text-ai-action shrink-0" />}
                      </button>
                    )}

                    {providerCatalogState?.unavailableReason && (
                      <div className="px-2.5 py-2 rounded-[9px] bg-warning/10 border border-warning/30 text-[11px] text-warning leading-snug">
                        {providerCatalogState.unavailableReason}
                      </div>
                    )}

                    {isLoadingCurrentModels && availableModels.length === 0 ? (
                      <div className="py-8 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-ai-action" />
                        <span>Loading models from host…</span>
                      </div>
                    ) : availableModels.length === 0 ? (
                      <div className="py-5 px-2 text-center space-y-2">
                        <div className="text-xs text-muted-foreground">
                          {modelSearch.trim()
                            ? `No catalog model matches "${modelSearch.trim()}"`
                            : providerCatalogState?.unavailableReason
                              ? 'Model catalog unavailable for this provider.'
                              : 'The host returned no models for this provider.'}
                        </div>
                        {!modelSearch.trim() && !providersOverride && (
                          <button
                            type="button"
                            onClick={() =>
                              void catalog.ensureModels(providerId, {
                                worktreeSelector,
                                sessionId,
                                force: true
                              })
                            }
                            className="min-h-[36px] px-3 rounded-[8px] border border-border text-xs hover-surface cursor-pointer"
                          >
                            Retry
                          </button>
                        )}
                      </div>
                    ) : (
                      availableModels.map((m, mi) => {
                        const isSelected = model === m.id
                        const efforts = getEffortsForModel(m, surface)
                        const isActive = activeIdx === mi + (showHostDefaultRow ? 1 : 0)
                        return (
                          <button
                            key={m.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            ref={(el) => {
                              if (el && isActive) el.scrollIntoView({ block: 'nearest' })
                            }}
                            onClick={() => {
                              nativeBridge.haptic('light')
                              onModelChange?.(m.id)
                              if (!onEffortChange) setOpen(false)
                            }}
                            className={cn(
                              'w-full min-h-[44px] flex items-start justify-between gap-2 px-2.5 py-2 rounded-[9px] text-left transition-colors cursor-pointer border',
                              isSelected
                                ? 'bg-ai-action/12 border-ai-action/35 text-foreground'
                                : 'border-transparent hover:bg-surface/90 text-foreground',
                              isActive && !isSelected && 'bg-surface'
                            )}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-medium truncate">
                                  {m.label || m.id}
                                </span>
                                {m.isDefault && (
                                  <span className="text-[9px] font-semibold px-1.5 py-px rounded-full bg-surface border border-border text-muted-foreground">
                                    default
                                  </span>
                                )}
                              </div>
                              {m.label && m.label !== m.id && (
                                <div className="text-[10.5px] font-mono text-muted-foreground truncate">
                                  {m.id}
                                </div>
                              )}
                              {((m.description && m.description !== m.id) || efforts.length > 0) && (
                                <div className="text-[10px] text-muted-foreground/85 mt-0.5 line-clamp-1">
                                  {m.description && m.description !== m.id
                                    ? m.description
                                    : `Effort: ${efforts.map((e) => e.label).join(' · ')}`}
                                </div>
                              )}
                            </div>
                            {isSelected && (
                              <Check className="w-3.5 h-3.5 text-ai-action shrink-0 mt-0.5" />
                            )}
                          </button>
                        )
                      })
                    )}

                    {/* Custom Model ID entry when searching */}
                    {modelSearch.trim() &&
                      !availableModels.some((m) => m.id === modelSearch.trim()) && (
                        <button
                          type="button"
                          onClick={() => {
                            nativeBridge.haptic('light')
                            onModelChange?.(modelSearch.trim())
                            setOpen(false)
                          }}
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[9px] border border-dashed border-border hover:border-foreground/40 hover:bg-surface/80 text-left cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-foreground truncate">
                              Use &ldquo;{modelSearch.trim()}&rdquo;
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              Custom model identifier
                            </div>
                          </div>
                          <Sparkles className="w-3.5 h-3.5 text-ai-action shrink-0" />
                        </button>
                      )}
                  </div>
                </div>
              )}
            </div>

            {/* Integrated Reasoning Effort Slider Footer inside Popover */}
            {onEffortChange && (
              <div className="p-2.5 border-t border-border/80 bg-sidebar/75">
                {resolvedEffortChoices.length > 0 ? (
                  <AiEffortSlider
                    variant="inline"
                    value={effort ?? ''}
                    onChange={onEffortChange}
                    choices={resolvedEffortChoices}
                    includeDefault={includeDefaultEffort}
                    defaultValue={effortState.defaultEffort}
                  />
                ) : (
                  <div className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                    <Gauge className="w-3.5 h-3.5 shrink-0" />
                    {effortState.known
                      ? 'This model has no adjustable effort.'
                      : 'Host has not reported effort levels for this model.'}
                  </div>
                )}
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  )
}

/* ============================================================================
 * 2. AiEffortSlider — Tactile Stepped Slider for Reasoning Effort
 * ========================================================================== */

export interface AiEffortChoice {
  id: string
  label?: string
}

const SHORT_EFFORT_LABELS: Record<string, string> = {
  '': 'Auto',
  none: 'Off',
  minimal: 'Min',
  low: 'Low',
  medium: 'Med',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max'
}

export interface AiEffortSliderProps {
  value: string
  onChange: (effort: string) => void
  choices?: AiEffortChoice[]
  includeDefault?: boolean
  /** Host default effort for the selected model; used when `value` is not one of the stops. */
  defaultValue?: string
  variant?: 'toolbar' | 'inline' | 'compact'
  disabled?: boolean
  label?: string
  className?: string
}

export function AiEffortSlider({
  value,
  onChange,
  choices,
  includeDefault = false,
  defaultValue,
  variant = 'inline',
  disabled = false,
  label = 'Reasoning Effort',
  className
}: AiEffortSliderProps) {
  const stops = useMemo<AiEffortChoice[]>(() => {
    // Effort levels come only from the host model's `efforts`; never fabricate stops.
    const base = choices ?? []
    const deduped: AiEffortChoice[] = []
    if (includeDefault && base.length > 0 && !base.some((c) => c.id === '')) {
      deduped.push({ id: '', label: 'Auto' })
    }
    for (const c of base) {
      if (!deduped.some((x) => x.id === c.id)) {
        deduped.push(c)
      }
    }
    return deduped
  }, [choices, includeDefault])

  // NOTE: every hook must run before any early return — switching to a model with
  // no effort choices (and back) otherwise changes the hook count (React #310).
  const currentIdx = useMemo(() => {
    if (stops.length === 0) return 0
    const idx = stops.findIndex((s) => s.id === value)
    if (idx >= 0) return idx
    // Fall back to the host default effort, else the first stop
    const defIdx = defaultValue ? stops.findIndex((s) => s.id === defaultValue) : -1
    return defIdx >= 0 ? defIdx : 0
  }, [stops, value, defaultValue])

  if (stops.length === 0) {
    if (variant === 'toolbar' || variant === 'compact') {
      const compact = variant === 'compact'
      return (
        <div
          className={cn(
            'inline-flex items-center gap-1.5 rounded-[8px] border border-border/70 bg-surface/50 text-muted-foreground select-none opacity-75',
            compact ? 'h-6 px-2 text-[10px]' : 'h-7 px-2.5 text-[11px]',
            className
          )}
          title="This model uses fixed reasoning effort"
        >
          <Gauge className={compact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
          <span>Default</span>
        </div>
      )
    }
    return (
      <div
        className={cn(
          'rounded-[11px] border border-border/70 bg-surface/40 px-3 py-2 flex items-center justify-between text-[11px] text-muted-foreground',
          className
        )}
      >
        <span className="inline-flex items-center gap-1.5">
          <Gauge className="w-3.5 h-3.5" />
          {label}
        </span>
        <span className="font-mono text-[10.5px]">Fixed by model</span>
      </div>
    )
  }

  const activeStop = stops[currentIdx] ?? stops[0]
  const maxIdx = Math.max(1, stops.length - 1)
  const pct = stops.length <= 1 ? 100 : (currentIdx / maxIdx) * 100

  const shortLabel =
    SHORT_EFFORT_LABELS[activeStop?.id ?? ''] ??
    activeStop?.label ??
    (activeStop?.id || 'Auto')

  const fullLabel = activeStop?.label || shortLabel

  const handleStep = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(stops.length - 1, nextIdx))
    const target = stops[clamped]
    if (!target || target.id === value) return
    nativeBridge.haptic('light')
    onChange(target.id)
  }

  if (variant === 'toolbar' || variant === 'compact') {
    const compact = variant === 'compact'
    return (
      <div
        className={cn(
          'inline-flex items-center gap-1.5 rounded-[8px] border border-border bg-card select-none',
          compact ? 'h-6 px-2' : 'h-7 px-2.5',
          disabled && 'opacity-50 pointer-events-none',
          className
        )}
        title={`Reasoning effort: ${fullLabel}`}
      >
        <Gauge className={cn('text-ai-action shrink-0', compact ? 'w-3 h-3' : 'w-3.5 h-3.5')} />
        <span
          className={cn(
            'font-medium text-muted-foreground shrink-0',
            compact ? 'text-[10px]' : 'text-[11px]'
          )}
        >
          Effort
        </span>
        <div className={cn('relative flex items-center', compact ? 'w-14' : 'w-[74px]')}>
          <div className="w-full h-1.5 rounded-full bg-surface border border-border/70 overflow-hidden pointer-events-none">
            <div
              className="h-full rounded-full bg-ai-action transition-all duration-150"
              style={{ width: `${Math.max(10, pct)}%` }}
            />
          </div>
          <input
            type="range"
            aria-label={label}
            min={0}
            max={stops.length - 1}
            step={1}
            disabled={disabled || stops.length <= 1}
            value={currentIdx}
            onChange={(e) => handleStep(Number(e.target.value))}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          />
          <div
            className="w-3 h-3 rounded-full bg-foreground border-2 border-card shadow-sm pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 transition-all duration-150"
            style={{ left: `${pct}%` }}
          />
        </div>
        <span
          className={cn(
            'font-mono font-semibold text-foreground shrink-0 text-right',
            compact ? 'text-[10px] min-w-[26px]' : 'text-[10.5px] min-w-[30px]'
          )}
        >
          {shortLabel}
        </span>
      </div>
    )
  }

  // Full inline card/form stepped slider with clickable tick stops
  return (
    <div
      className={cn(
        'rounded-[11px] border border-border bg-card/85 px-3 py-2.5 space-y-2',
        disabled && 'opacity-55 pointer-events-none',
        className
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <Gauge className="w-3.5 h-3.5 text-ai-action" />
          {label}
        </span>
        <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full bg-ai-action/14 text-ai-action border border-ai-action/25">
          {fullLabel}
        </span>
      </div>

      <div className="relative flex items-center h-5 px-1">
        <div className="w-full h-1.5 rounded-full bg-surface border border-border/80 overflow-hidden pointer-events-none">
          <div
            className="h-full rounded-full bg-ai-action transition-all duration-150"
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Visual Tick Dots */}
        <div className="absolute inset-x-1 flex items-center justify-between pointer-events-none">
          {stops.map((s, idx) => (
            <span
              key={s.id || 'auto'}
              className={cn(
                'w-2 h-2 rounded-full transition-colors',
                idx <= currentIdx ? 'bg-ai-action' : 'bg-border'
              )}
            />
          ))}
        </div>

        <input
          type="range"
          aria-label={label}
          min={0}
          max={stops.length - 1}
          step={1}
          disabled={disabled || stops.length <= 1}
          value={currentIdx}
          onChange={(e) => handleStep(Number(e.target.value))}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />

        <div
          className="w-4 h-4 rounded-full bg-foreground border-2 border-card shadow-md pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 transition-all duration-150"
          style={{ left: `calc(4px + (100% - 8px) * ${pct / 100})` }}
        />
      </div>

      <div className="flex items-center justify-between gap-1">
        {stops.map((s, idx) => {
          const isCurrent = idx === currentIdx
          return (
            <button
              key={s.id || 'auto'}
              type="button"
              onClick={() => handleStep(idx)}
              title={s.id && s.id === defaultValue ? `${s.label ?? s.id} (default)` : s.label ?? s.id}
              className={cn(
                'text-[10px] px-2 min-h-[36px] rounded-[5px] transition-colors cursor-pointer',
                isCurrent
                  ? 'text-foreground font-semibold bg-surface'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {SHORT_EFFORT_LABELS[s.id] ?? s.label ?? s.id}
              {s.id && s.id === defaultValue ? '*' : ''}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/* ============================================================================
 * 3. AiModeDropdown — Rich Portaled Mode Dropdown (Build/Plan + Permissions)
 * ========================================================================== */

export interface AiModeOption {
  id: string
  label: string
  description?: string
  icon?: 'default' | 'build' | 'plan' | 'ask' | 'accept-edits' | 'auto' | 'full-access'
}

export const DEFAULT_PERMISSION_MODE_OPTIONS: AiModeOption[] = [
  { id: 'own', label: 'Host Default', description: 'Follow remote host policy', icon: 'default' },
  { id: 'ask', label: 'Ask', description: 'Confirm before edits & commands', icon: 'ask' },
  {
    id: 'accept-edits',
    label: 'Accept Edits',
    description: 'Auto-approve file edits, ask for shell',
    icon: 'accept-edits'
  },
  { id: 'auto', label: 'Auto', description: 'Autonomous execution with guardrails', icon: 'auto' },
  {
    id: 'full-access',
    label: 'Full Access',
    description: 'Unrestricted tools & shell commands',
    icon: 'full-access'
  }
]

export const DEFAULT_LAUNCH_MODE_OPTIONS: AiModeOption[] = [
  { id: '', label: 'Host Default', description: 'Use default permission & workflow mode', icon: 'default' },
  { id: 'default', label: 'Build', description: 'Standard implementation mode', icon: 'build' },
  { id: 'plan', label: 'Plan', description: 'Read-only planning before changes', icon: 'plan' },
  { id: 'ask', label: 'Ask', description: 'Prompt before running tools', icon: 'ask' },
  { id: 'accept-edits', label: 'Accept Edits', description: 'Auto-accept file edits', icon: 'accept-edits' },
  { id: 'auto', label: 'Auto', description: 'Autonomous agent workflow', icon: 'auto' },
  { id: 'full-access', label: 'Full Access', description: 'Unrestricted execution', icon: 'full-access' }
]

function ModeIcon({ kind, className = 'w-3.5 h-3.5' }: { kind?: AiModeOption['icon']; className?: string }) {
  switch (kind) {
    case 'plan':
      return <MapIcon className={cn(className, 'text-ai-action')} />
    case 'build':
      return <Hammer className={cn(className, 'text-foreground/85')} />
    case 'ask':
      return <Shield className={cn(className, 'text-sky-500')} />
    case 'accept-edits':
      return <FileCheck2 className={cn(className, 'text-emerald-500')} />
    case 'auto':
      return <Sparkles className={cn(className, 'text-violet-500')} />
    case 'full-access':
      return <ShieldAlert className={cn(className, 'text-warning')} />
    default:
      return <SlidersHorizontal className={cn(className, 'text-muted-foreground')} />
  }
}

export interface AiModeDropdownProps {
  /** Provider ID used to filter exact `orca-new` supported permission & interaction modes */
  providerId?: string
  /** Surface determines whether terminal or chat permission modes apply */
  surface?: 'chat' | 'terminal'
  /** Set false when the selected model reports `supportsAutoMode === false` */
  supportsAutoMode?: boolean
  /** Override whether Build/Plan workflow mode is shown */
  supportsInteractionMode?: boolean

  /** Dual-group chat mode: Interaction (Build/Plan) + Permission */
  interactionMode?: 'default' | 'plan'
  onInteractionModeChange?: (next: 'default' | 'plan') => void
  permissionMode?: string
  onPermissionModeChange?: (next: string) => void

  /** Single-value mode (e.g. Terminal Launcher / Automations / Plans) */
  mode?: string
  onModeChange?: (next: string) => void
  options?: AiModeOption[]

  variant?: 'toolbar' | 'field' | 'compact'
  disabled?: boolean
  className?: string
}

export function AiModeDropdown({
  providerId,
  surface = 'chat',
  supportsAutoMode,
  supportsInteractionMode,
  interactionMode,
  onInteractionModeChange,
  permissionMode,
  onPermissionModeChange,
  mode,
  onModeChange,
  options,
  variant = 'toolbar',
  disabled = false,
  className
}: AiModeDropdownProps) {
  const [open, setOpen] = useState(false)
  const anchorRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)

  const isDual = Boolean(onInteractionModeChange || onPermissionModeChange)

  const showInteractionMode = Boolean(
    onInteractionModeChange &&
      (supportsInteractionMode ?? (providerId ? providerSupportsInteractionMode(providerId) : true))
  )

  const allowedChatPerms = useMemo<OrcaPermissionChoice[] | null>(() => {
    if (!providerId) return ['own', 'ask', 'accept-edits', 'auto', 'full-access']
    return getChatPermissionChoicesForProvider(providerId, { supportsAutoMode })
  }, [providerId, supportsAutoMode])

  const filteredPermissionOptions = useMemo(() => {
    if (allowedChatPerms === null) return []
    return DEFAULT_PERMISSION_MODE_OPTIONS.filter((o) =>
      allowedChatPerms.includes(o.id as OrcaPermissionChoice)
    )
  }, [allowedChatPerms])

  const singleOptions = useMemo(() => {
    if (options) return options
    if (!providerId) return DEFAULT_LAUNCH_MODE_OPTIONS
    const perms =
      surface === 'terminal'
        ? getTerminalPermissionChoicesForProvider(providerId)
        : (getChatPermissionChoicesForProvider(providerId, { supportsAutoMode }) ?? ['own'])
    const allowPlan = providerSupportsInteractionMode(providerId)
    return DEFAULT_LAUNCH_MODE_OPTIONS.filter((o) => {
      if (o.id === '' || o.id === 'default') return true
      if (o.id === 'plan') return allowPlan
      return perms.includes(o.id as OrcaPermissionChoice)
    })
  }, [options, providerId, surface, supportsAutoMode])

  const pos = useAnchoredRect(open, anchorRef, 270, isDual ? 340 : 280)
  useDismissPopover(open, () => setOpen(false), anchorRef, panelRef)

  const activeSingle = useMemo(
    () => singleOptions.find((o) => o.id === (mode ?? '')) ?? singleOptions[0],
    [singleOptions, mode]
  )

  const activePerm = useMemo(
    () =>
      filteredPermissionOptions.find((o) => o.id === (permissionMode ?? 'own')) ??
      filteredPermissionOptions[0] ??
      DEFAULT_PERMISSION_MODE_OPTIONS[0],
    [filteredPermissionOptions, permissionMode]
  )

  const triggerIconKind: AiModeOption['icon'] = isDual
    ? showInteractionMode && interactionMode === 'plan'
      ? 'plan'
      : activePerm.icon
    : activeSingle?.icon

  const triggerLabel = isDual
    ? showInteractionMode
      ? `${interactionMode === 'plan' ? 'Plan' : 'Build'}${
          allowedChatPerms !== null && permissionMode && permissionMode !== 'own'
            ? ` · ${activePerm.label}`
            : ''
        }`
      : allowedChatPerms === null
        ? 'All Tools'
        : activePerm.label
    : activeSingle?.label ?? 'Mode'

  const triggerHeight =
    variant === 'compact'
      ? 'h-6 px-2 text-[10.5px]'
      : variant === 'field'
        ? 'h-9 px-3 text-xs w-full'
        : 'h-7 px-2.5 text-xs'

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        disabled={disabled}
        onClick={() => {
          nativeBridge.haptic('light')
          setOpen((v) => !v)
        }}
        className={cn(
          'inline-flex items-center justify-between gap-1.5 rounded-[8px] border transition-all cursor-pointer select-none',
          open
            ? 'bg-card border-foreground/45 ring-2 ring-ring/25 text-foreground'
            : isDual && interactionMode === 'plan'
              ? 'bg-ai-action/14 border-ai-action/40 text-ai-action hover:bg-ai-action/20'
              : 'bg-card border-border text-foreground hover:border-foreground/30 hover:bg-surface/80',
          'disabled:opacity-55 disabled:cursor-not-allowed',
          triggerHeight,
          className
        )}
        title={`Mode: ${triggerLabel}`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          <ModeIcon kind={triggerIconKind} className={variant === 'compact' ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
          <span className="font-medium truncate">{triggerLabel}</span>
        </span>
        <ChevronDown
          className={cn(
            'w-3 h-3 text-muted-foreground shrink-0 transition-transform',
            open && 'rotate-180 text-foreground'
          )}
        />
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={panelRef}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              width: pos.width,
              zIndex: 9999
            }}
            className="rounded-[13px] orca-popover border border-border shadow-2xl overflow-hidden animate-orca-in p-1.5 space-y-1.5"
          >
            {isDual ? (
              <>
                {showInteractionMode && onInteractionModeChange && (
                  <div className="space-y-1">
                    <div className="px-2 pt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Workflow Mode
                    </div>
                    <div className="grid grid-cols-2 gap-1 px-0.5">
                      {(
                        [
                          { id: 'default', label: 'Build', desc: 'Edit & execute', icon: 'build' },
                          { id: 'plan', label: 'Plan', desc: 'Design first', icon: 'plan' }
                        ] as const
                      ).map((item) => {
                        const active = (interactionMode ?? 'default') === item.id
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              nativeBridge.haptic('light')
                              onInteractionModeChange(item.id)
                            }}
                            className={cn(
                              'flex items-center gap-2 px-2.5 py-2 rounded-[9px] border text-left transition-all cursor-pointer',
                              active
                                ? 'bg-ai-action/14 border-ai-action/40 text-foreground'
                                : 'bg-surface/50 border-transparent hover:bg-surface text-foreground/90'
                            )}
                          >
                            <ModeIcon kind={item.icon} className="w-3.5 h-3.5 shrink-0" />
                            <div className="min-w-0">
                              <div className="text-xs font-medium leading-tight">{item.label}</div>
                              <div className="text-[10px] text-muted-foreground truncate">
                                {item.desc}
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                {onPermissionModeChange && (
                  <div
                    className={cn(
                      'space-y-0.5',
                      showInteractionMode && 'border-t border-border/70 pt-1.5'
                    )}
                  >
                    <div className="px-2 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Approval Policy
                    </div>
                    {filteredPermissionOptions.length === 0 ? (
                      <div className="px-2.5 py-2 text-[11px] text-muted-foreground">
                        This agent runs all tools without approval prompts.
                      </div>
                    ) : (
                      filteredPermissionOptions.map((opt) => {
                        const active = (permissionMode ?? 'own') === opt.id
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              nativeBridge.haptic('light')
                              onPermissionModeChange(opt.id)
                              setOpen(false)
                            }}
                            className={cn(
                              'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[8px] text-left cursor-pointer transition-colors',
                              active
                                ? 'bg-card text-foreground border border-border'
                                : 'hover:bg-surface text-foreground/90 border border-transparent'
                            )}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <ModeIcon kind={opt.icon} className="w-3.5 h-3.5 shrink-0" />
                              <div className="min-w-0">
                                <div className="text-xs font-medium leading-tight">{opt.label}</div>
                                {opt.description && (
                                  <div className="text-[10px] text-muted-foreground truncate">
                                    {opt.description}
                                  </div>
                                )}
                              </div>
                            </div>
                            {active && <Check className="w-3.5 h-3.5 text-ai-action shrink-0" />}
                          </button>
                        )
                      })
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-0.5">
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Execution Mode
                </div>
                {singleOptions.map((opt) => {
                  const active = (mode ?? '') === opt.id
                  return (
                    <button
                      key={opt.id || 'default'}
                      type="button"
                      onClick={() => {
                        nativeBridge.haptic('light')
                        onModeChange?.(opt.id)
                        setOpen(false)
                      }}
                      className={cn(
                        'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[8px] text-left cursor-pointer transition-colors',
                        active
                          ? 'bg-card text-foreground border border-border'
                          : 'hover:bg-surface text-foreground/90 border border-transparent'
                      )}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ModeIcon kind={opt.icon} className="w-3.5 h-3.5 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium leading-tight">{opt.label}</div>
                          {opt.description && (
                            <div className="text-[10px] text-muted-foreground truncate">
                              {opt.description}
                            </div>
                          )}
                        </div>
                      </div>
                      {active && <Check className="w-3.5 h-3.5 text-ai-action shrink-0" />}
                    </button>
                  )
                })}
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  )
}
