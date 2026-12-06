import React from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ClipboardPaste,
  CornerDownLeft,
  Delete,
  Eraser,
  Minus,
  Plus,
} from 'lucide-react';
import { nativeBridge } from '@/native/bridge';
import { cn } from '@/components/ui';

export interface TerminalAccessoryBarProps {
  ctrlArmed: boolean;
  altArmed: boolean;
  onToggleCtrl: () => void;
  onToggleAlt: () => void;
  onSendRaw: (seq: string) => void;
  onPaste: () => void;
  onClear: () => void;
  onFontDelta: (delta: number) => void;
  onHideKeyboard: () => void;
  fontSize: number;
}

interface KeyBtnProps {
  label: string;
  title?: string;
  active?: boolean;
  danger?: boolean;
  onPress: () => void;
  children?: React.ReactNode;
}

function KeyBtn({ label, title, active, danger, onPress, children }: KeyBtnProps) {
  return (
    <button
      type="button"
      title={title ?? label}
      aria-label={label}
      aria-pressed={active}
      onPointerDown={(e) => {
        // Prevent stealing focus from xterm textarea on iPadOS
        e.preventDefault();
      }}
      onClick={() => {
        nativeBridge.haptic('light');
        onPress();
      }}
      className={cn(
        'h-8 min-w-[36px] px-2.5 rounded-md border text-[11.5px] font-mono font-medium inline-flex items-center justify-center gap-1 shrink-0 select-none cursor-pointer transition-colors',
        active
          ? 'bg-primary text-primary-foreground border-primary'
          : danger
          ? 'bg-destructive/12 text-destructive border-destructive/30 hover:bg-destructive/20'
          : 'bg-card text-foreground border-border hover-surface'
      )}
    >
      {children ?? label}
    </button>
  );
}

export function TerminalAccessoryBar({
  ctrlArmed,
  altArmed,
  onToggleCtrl,
  onToggleAlt,
  onSendRaw,
  onPaste,
  onClear,
  onFontDelta,
  onHideKeyboard,
  fontSize,
}: TerminalAccessoryBarProps) {
  return (
    <div
      aria-label="Terminal Accessory Bar"
      className="h-11 px-2 border-t border-border bg-sidebar flex items-center gap-1.5 overflow-x-auto orca-scroll shrink-0 select-none"
    >
      <KeyBtn label="Paste" onPress={onPaste}>
        <ClipboardPaste className="w-3.5 h-3.5" />
        <span className="font-sans text-[11px]">Paste</span>
      </KeyBtn>

      <div className="w-px h-5 bg-border shrink-0 mx-0.5" />

      <KeyBtn label="Escape" onPress={() => onSendRaw('\x1b')}>
        Esc
      </KeyBtn>
      <KeyBtn label="Tab" onPress={() => onSendRaw('\t')}>
        Tab
      </KeyBtn>
      <KeyBtn
        label="Ctrl modifier (one-shot)"
        active={ctrlArmed}
        onPress={onToggleCtrl}
      >
        Ctrl
      </KeyBtn>
      <KeyBtn
        label="Alt modifier (one-shot)"
        active={altArmed}
        onPress={onToggleAlt}
      >
        Alt
      </KeyBtn>

      <div className="w-px h-5 bg-border shrink-0 mx-0.5" />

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

      <div className="w-px h-5 bg-border shrink-0 mx-0.5" />

      <KeyBtn label="Interrupt (^C)" danger onPress={() => onSendRaw('\x03')}>
        ^C
      </KeyBtn>
      <KeyBtn label="EOF (^D)" onPress={() => onSendRaw('\x04')}>
        ^D
      </KeyBtn>
      <KeyBtn label="Suspend (^Z)" onPress={() => onSendRaw('\x1a')}>
        ^Z
      </KeyBtn>

      <div className="w-px h-5 bg-border shrink-0 mx-0.5" />

      <KeyBtn label="Clear terminal" onPress={onClear}>
        <Eraser className="w-3.5 h-3.5" />
      </KeyBtn>
      <KeyBtn label="Decrease font size" title={`Font size (${fontSize}px)`} onPress={() => onFontDelta(-1)}>
        <Minus className="w-3.5 h-3.5" />
      </KeyBtn>
      <KeyBtn label="Increase font size" title={`Font size (${fontSize}px)`} onPress={() => onFontDelta(1)}>
        <Plus className="w-3.5 h-3.5" />
      </KeyBtn>

      <div className="ml-auto shrink-0 pl-1">
        <KeyBtn label="Hide Keyboard" onPress={onHideKeyboard}>
          <ChevronDown className="w-4 h-4" />
        </KeyBtn>
      </div>
    </div>
  );
}
