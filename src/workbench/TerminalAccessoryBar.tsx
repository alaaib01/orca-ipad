import React from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ClipboardCopy,
  ClipboardPaste,
  CornerDownLeft,
  Delete,
  Eraser,
  Keyboard,
  Minus,
  Plus,
  TextSelect,
} from 'lucide-react';
import { nativeBridge } from '@/native/bridge';
import { cn } from '@/components/ui';

export interface TerminalAccessoryBarProps {
  ctrlArmed: boolean;
  altArmed: boolean;
  hasSelection: boolean;
  selectMode: boolean;
  keyboardOpen: boolean;
  copiedFlash: boolean;
  onToggleCtrl: () => void;
  onToggleAlt: () => void;
  onSendRaw: (seq: string) => void;
  onCopy: () => void;
  onPaste: () => void;
  onToggleSelectMode: () => void;
  onClear: () => void;
  onFontDelta: (delta: number) => void;
  onToggleKeyboard: () => void;
  fontSize: number;
}

interface KeyBtnProps {
  label: string;
  title?: string;
  armedTone?: 'violet' | 'amber' | 'success' | null;
  danger?: boolean;
  onPress: () => void;
  children?: React.ReactNode;
}

function KeyBtn({ label, title, armedTone, danger, onPress, children }: KeyBtnProps) {
  const keepFocus = (e: React.SyntheticEvent) => {
    // Prevent stealing focus from xterm textarea on iPadOS WKWebView
    e.preventDefault();
  };

  return (
    <button
      type="button"
      title={title ?? label}
      aria-label={label}
      aria-pressed={Boolean(armedTone)}
      onPointerDown={keepFocus}
      onMouseDown={keepFocus}
      onClick={() => {
        nativeBridge.haptic('light');
        onPress();
      }}
      className={cn(
        'h-8 min-w-[36px] px-2.5 rounded-[8px] border text-[11.5px] font-mono font-medium inline-flex items-center justify-center gap-1 shrink-0 select-none cursor-pointer transition-all duration-120 active:scale-[0.94]',
        armedTone === 'violet'
          ? 'bg-ai-action/20 text-ai-action border-ai-action/50 ring-2 ring-ai-action/40 [box-shadow:var(--highlight-rim)]'
          : armedTone === 'amber'
            ? 'bg-warning/20 text-warning border-warning/50 ring-2 ring-warning/40 [box-shadow:var(--highlight-rim)]'
            : armedTone === 'success'
              ? 'bg-success/15 text-success border-success/40 [box-shadow:var(--highlight-rim)]'
              : danger
                ? 'bg-destructive/12 text-destructive border-destructive/30 hover:bg-destructive/20'
                : 'bg-card text-foreground border-border [box-shadow:var(--shadow-button),var(--highlight-rim)] hover:bg-surface'
      )}
    >
      {children ?? label}
    </button>
  );
}

export function TerminalAccessoryBar({
  ctrlArmed,
  altArmed,
  hasSelection,
  selectMode,
  keyboardOpen,
  copiedFlash,
  onToggleCtrl,
  onToggleAlt,
  onSendRaw,
  onCopy,
  onPaste,
  onToggleSelectMode,
  onClear,
  onFontDelta,
  onToggleKeyboard,
  fontSize,
}: TerminalAccessoryBarProps) {
  return (
    <div
      aria-label="Terminal Accessory Bar"
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      className="h-12 px-2.5 border-t border-border orca-glass flex items-center gap-1.5 overflow-x-auto orca-scroll overscroll-contain shrink-0 select-none"
    >
      {/* Modifiers Group */}
      <div className="inline-flex items-center gap-1 shrink-0">
        <KeyBtn label="Escape" onPress={() => onSendRaw('\x1b')}>
          Esc
        </KeyBtn>
        <KeyBtn label="Tab" onPress={() => onSendRaw('\t')}>
          Tab
        </KeyBtn>
        <KeyBtn
          label="Ctrl modifier (one-shot)"
          armedTone={ctrlArmed ? 'violet' : null}
          onPress={onToggleCtrl}
        >
          Ctrl
        </KeyBtn>
        <KeyBtn
          label="Alt modifier (one-shot)"
          armedTone={altArmed ? 'amber' : null}
          onPress={onToggleAlt}
        >
          Alt
        </KeyBtn>
      </div>

      <div className="w-px h-5 bg-border shrink-0 mx-0.5" />

      {/* Navigation Group */}
      <div className="inline-flex items-center gap-1 shrink-0">
        <KeyBtn label="Left arrow" onPress={() => onSendRaw('\x1b[D')}>
          <ArrowLeft className="w-3.5 h-3.5" />
        </KeyBtn>
        <KeyBtn label="Up arrow" onPress={() => onSendRaw('\x1b[A')}>
          <ArrowUp className="w-3.5 h-3.5" />
        </KeyBtn>
        <KeyBtn label="Down arrow" onPress={() => onSendRaw('\x1b[B')}>
          <ArrowDown className="w-3.5 h-3.5" />
        </KeyBtn>
        <KeyBtn label="Right arrow" onPress={() => onSendRaw('\x1b[C')}>
          <ArrowRight className="w-3.5 h-3.5" />
        </KeyBtn>
        <KeyBtn label="Backspace" onPress={() => onSendRaw('\x7f')}>
          <Delete className="w-3.5 h-3.5" />
        </KeyBtn>
        <KeyBtn label="Return" onPress={() => onSendRaw('\r')}>
          <CornerDownLeft className="w-3.5 h-3.5" />
        </KeyBtn>
      </div>

      <div className="w-px h-5 bg-border shrink-0 mx-0.5" />

      {/* Signals Group */}
      <div className="inline-flex items-center gap-1 shrink-0">
        <KeyBtn label="Interrupt (^C)" danger onPress={() => onSendRaw('\x03')}>
          ^C
        </KeyBtn>
        <KeyBtn label="EOF (^D)" onPress={() => onSendRaw('\x04')}>
          ^D
        </KeyBtn>
        <KeyBtn label="Suspend (^Z)" onPress={() => onSendRaw('\x1a')}>
          ^Z
        </KeyBtn>
      </div>

      <div className="w-px h-5 bg-border shrink-0 mx-0.5" />

      {/* Selection & Clipboard Group */}
      <div className="inline-flex items-center gap-1 shrink-0">
        <KeyBtn
          label={selectMode ? 'Exit text selection mode' : 'Select terminal text'}
          armedTone={selectMode ? 'violet' : null}
          onPress={onToggleSelectMode}
        >
          <TextSelect className="w-3.5 h-3.5" />
          <span className="font-sans text-[11px]">
            {selectMode ? 'Done' : 'Select'}
          </span>
        </KeyBtn>
        <KeyBtn
          label={hasSelection ? 'Copy selection' : 'Copy visible screen'}
          armedTone={copiedFlash ? 'success' : hasSelection ? 'violet' : null}
          onPress={onCopy}
        >
          {copiedFlash ? (
            <Check className="w-3.5 h-3.5" />
          ) : (
            <ClipboardCopy className="w-3.5 h-3.5" />
          )}
          <span className="font-sans text-[11px]">
            {copiedFlash ? 'Copied' : 'Copy'}
          </span>
        </KeyBtn>
        <KeyBtn label="Paste" onPress={onPaste}>
          <ClipboardPaste className="w-3.5 h-3.5" />
          <span className="font-sans text-[11px]">Paste</span>
        </KeyBtn>
        <KeyBtn label="Clear terminal" onPress={onClear}>
          <Eraser className="w-3.5 h-3.5" />
        </KeyBtn>
        <KeyBtn
          label="Decrease font size"
          title={`Font size (${fontSize}px)`}
          onPress={() => onFontDelta(-1)}
        >
          <Minus className="w-3.5 h-3.5" />
        </KeyBtn>
        <span className="px-1 font-mono text-[10.5px] text-muted-foreground orca-tabular">
          {fontSize}
        </span>
        <KeyBtn
          label="Increase font size"
          title={`Font size (${fontSize}px)`}
          onPress={() => onFontDelta(1)}
        >
          <Plus className="w-3.5 h-3.5" />
        </KeyBtn>
      </div>

      <div className="ml-auto shrink-0 pl-1">
        <KeyBtn
          label={keyboardOpen ? 'Hide Keyboard' : 'Show Keyboard'}
          onPress={onToggleKeyboard}
        >
          {keyboardOpen ? (
            <ChevronDown className="w-4 h-4" />
          ) : (
            <Keyboard className="w-4 h-4" />
          )}
        </KeyBtn>
      </div>
    </div>
  );
}
