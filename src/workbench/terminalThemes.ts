import type { ITheme } from '@xterm/xterm';

export interface TerminalThemePreset {
  id: string;
  name: string;
  mode: 'dark' | 'light';
  theme: ITheme;
}

export type TerminalFontPresetId =
  | 'sf-mono'
  | 'menlo'
  | 'jetbrains'
  | 'fira-code'
  | 'monaco'
  | 'custom';

export interface TerminalVisualSettings {
  darkTheme: string;
  lightTheme: string;
  useSeparateLightTheme: boolean;
  fontPreset: TerminalFontPresetId;
  customFontFamily: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  cursorStyle: 'block' | 'bar' | 'underline';
  cursorBlink: boolean;
  scrollback: number;
  minimumContrastRatio: number;
  drawBoldTextInBrightColors: boolean;
  webglRenderer: boolean;
}

export const DEFAULT_TERMINAL_VISUAL_SETTINGS: TerminalVisualSettings = {
  darkTheme: 'Ghostty Default Style Dark',
  lightTheme: 'GitHub Light',
  useSeparateLightTheme: true,
  fontPreset: 'sf-mono',
  customFontFamily: '',
  fontSize: 13,
  lineHeight: 1.25,
  letterSpacing: 0,
  cursorStyle: 'block',
  cursorBlink: true,
  scrollback: 5000,
  minimumContrastRatio: 4.5,
  drawBoldTextInBrightColors: true,
  // DOM/Canvas default avoids WKWebView WebGL glyph blur & Nerd Font atlas clipping
  webglRenderer: false,
};

export const TERMINAL_FONT_PRESETS: Array<{
  id: TerminalFontPresetId;
  label: string;
  stack: string;
}> = [
  {
    id: 'sf-mono',
    label: 'SF Mono (Apple Default)',
    stack: '"SF Mono", "OrcaNerdSymbols", Menlo, Monaco, ui-monospace, monospace',
  },
  {
    id: 'menlo',
    label: 'Menlo',
    stack: 'Menlo, "OrcaNerdSymbols", "SF Mono", Monaco, ui-monospace, monospace',
  },
  {
    id: 'jetbrains',
    label: 'JetBrains Mono',
    stack: '"JetBrains Mono", "JetBrainsMono Nerd Font", "OrcaNerdSymbols", "SF Mono", Menlo, monospace',
  },
  {
    id: 'fira-code',
    label: 'Fira Code',
    stack: '"Fira Code", "FiraCode Nerd Font", "OrcaNerdSymbols", "SF Mono", Menlo, monospace',
  },
  {
    id: 'monaco',
    label: 'Monaco',
    stack: 'Monaco, "OrcaNerdSymbols", Menlo, "SF Mono", ui-monospace, monospace',
  },
  {
    id: 'custom',
    label: 'Custom Font Family…',
    stack: '"SF Mono", "OrcaNerdSymbols", Menlo, monospace',
  },
];

export function resolveTerminalFontFamily(settings: TerminalVisualSettings): string {
  if (settings.fontPreset === 'custom' && settings.customFontFamily.trim()) {
    const custom = settings.customFontFamily.trim();
    if (custom.toLowerCase().includes('orcanerdsymbols')) return custom;
    return `${custom}, "OrcaNerdSymbols", "SF Mono", Menlo, monospace`;
  }
  const found = TERMINAL_FONT_PRESETS.find((p) => p.id === settings.fontPreset);
  return found?.stack ?? TERMINAL_FONT_PRESETS[0].stack;
}

export const TERMINAL_THEME_PRESETS: TerminalThemePreset[] = [
  {
    id: 'Ghostty Default Style Dark',
    name: 'Ghostty Dark',
    mode: 'dark',
    theme: {
      background: '#17191e',
      foreground: '#e6eaf0',
      cursor: '#e6eaf0',
      cursorAccent: '#17191e',
      selectionBackground: 'rgba(139, 92, 246, 0.36)',
      black: '#282c34',
      red: '#e06c75',
      green: '#98c379',
      yellow: '#e5c07b',
      blue: '#61afef',
      magenta: '#c678dd',
      cyan: '#56b6c2',
      white: '#dcdfe4',
      brightBlack: '#6b7280',
      brightRed: '#f07178',
      brightGreen: '#a9dc76',
      brightYellow: '#ffd866',
      brightBlue: '#78dce8',
      brightMagenta: '#d49df0',
      brightCyan: '#72d5e0',
      brightWhite: '#ffffff',
    },
  },
  {
    id: 'Obsidian Studio',
    name: 'Obsidian Studio',
    mode: 'dark',
    theme: {
      background: '#090a0d',
      foreground: '#f4f5f8',
      cursor: '#f4f5f8',
      cursorAccent: '#090a0d',
      selectionBackground: 'rgba(124, 58, 237, 0.4)',
      black: '#272a34',
      red: '#f87171',
      green: '#4ade80',
      yellow: '#fbbf24',
      blue: '#60a5fa',
      magenta: '#c084fc',
      cyan: '#22d3ee',
      white: '#e4e6ed',
      brightBlack: '#747c8c',
      brightRed: '#fca5a5',
      brightGreen: '#86efac',
      brightYellow: '#fde047',
      brightBlue: '#93c5fd',
      brightMagenta: '#d8b4fe',
      brightCyan: '#67e8f9',
      brightWhite: '#ffffff',
    },
  },
  {
    id: 'TokyoNight',
    name: 'Tokyo Night',
    mode: 'dark',
    theme: {
      background: '#1a1b26',
      foreground: '#c0caf5',
      cursor: '#c0caf5',
      cursorAccent: '#1a1b26',
      selectionBackground: 'rgba(122, 162, 247, 0.32)',
      black: '#24283b',
      red: '#f7768e',
      green: '#9ece6a',
      yellow: '#e0af68',
      blue: '#7aa2f7',
      magenta: '#bb9af7',
      cyan: '#7dcfff',
      white: '#a9b1d6',
      brightBlack: '#565f89',
      brightRed: '#ff899d',
      brightGreen: '#b9f27c',
      brightYellow: '#ff9e64',
      brightBlue: '#8db0ff',
      brightMagenta: '#c7a9ff',
      brightCyan: '#a4daff',
      brightWhite: '#e0e6ff',
    },
  },
  {
    id: 'Catppuccin Mocha',
    name: 'Catppuccin Mocha',
    mode: 'dark',
    theme: {
      background: '#1e1e2e',
      foreground: '#cdd6f4',
      cursor: '#f5e0dc',
      cursorAccent: '#1e1e2e',
      selectionBackground: 'rgba(180, 190, 254, 0.3)',
      black: '#45475a',
      red: '#f38ba8',
      green: '#a6e3a1',
      yellow: '#f9e2af',
      blue: '#89b4fa',
      magenta: '#f5c2e7',
      cyan: '#94e2d5',
      white: '#bac2de',
      brightBlack: '#6c7086',
      brightRed: '#f38ba8',
      brightGreen: '#a6e3a1',
      brightYellow: '#f9e2af',
      brightBlue: '#89b4fa',
      brightMagenta: '#cba6f7',
      brightCyan: '#89dceb',
      brightWhite: '#ffffff',
    },
  },
  {
    id: 'Dracula',
    name: 'Dracula',
    mode: 'dark',
    theme: {
      background: '#21222c',
      foreground: '#f8f8f2',
      cursor: '#f8f8f2',
      cursorAccent: '#21222c',
      selectionBackground: 'rgba(68, 71, 90, 0.7)',
      black: '#282a36',
      red: '#ff5555',
      green: '#50fa7b',
      yellow: '#f1fa8c',
      blue: '#bd93f9',
      magenta: '#ff79c6',
      cyan: '#8be9fd',
      white: '#f8f8f2',
      brightBlack: '#6272a4',
      brightRed: '#ff6e6e',
      brightGreen: '#69ff94',
      brightYellow: '#ffffa5',
      brightBlue: '#d6acff',
      brightMagenta: '#ff92df',
      brightCyan: '#a4ffff',
      brightWhite: '#ffffff',
    },
  },
  {
    id: 'One Dark',
    name: 'One Dark',
    mode: 'dark',
    theme: {
      background: '#1e2127',
      foreground: '#abb2bf',
      cursor: '#528bff',
      cursorAccent: '#1e2127',
      selectionBackground: 'rgba(82, 139, 255, 0.3)',
      black: '#282c34',
      red: '#e06c75',
      green: '#98c379',
      yellow: '#d19a66',
      blue: '#61afef',
      magenta: '#c678dd',
      cyan: '#56b6c2',
      white: '#dcdfe4',
      brightBlack: '#5c6370',
      brightRed: '#e06c75',
      brightGreen: '#98c379',
      brightYellow: '#e5c07b',
      brightBlue: '#61afef',
      brightMagenta: '#c678dd',
      brightCyan: '#56b6c2',
      brightWhite: '#ffffff',
    },
  },
  {
    id: 'Nord',
    name: 'Nord',
    mode: 'dark',
    theme: {
      background: '#2e3440',
      foreground: '#e5e9f0',
      cursor: '#eceff4',
      cursorAccent: '#2e3440',
      selectionBackground: 'rgba(136, 192, 208, 0.3)',
      black: '#3b4252',
      red: '#bf616a',
      green: '#a3be8c',
      yellow: '#ebcb8b',
      blue: '#81a1c1',
      magenta: '#b48ead',
      cyan: '#88c0d0',
      white: '#e5e9f0',
      brightBlack: '#616e88',
      brightRed: '#d08770',
      brightGreen: '#b5d19d',
      brightYellow: '#f0d59e',
      brightBlue: '#8fbcbb',
      brightMagenta: '#c7a4c2',
      brightCyan: '#9bd3e3',
      brightWhite: '#eceff4',
    },
  },
  {
    id: 'GruvboxDark',
    name: 'Gruvbox Dark',
    mode: 'dark',
    theme: {
      background: '#1d2021',
      foreground: '#ebdbb2',
      cursor: '#ebdbb2',
      cursorAccent: '#1d2021',
      selectionBackground: 'rgba(215, 153, 33, 0.32)',
      black: '#282828',
      red: '#fb4934',
      green: '#b8bb26',
      yellow: '#fabd2f',
      blue: '#83a598',
      magenta: '#d3869b',
      cyan: '#8ec07c',
      white: '#d5c4a1',
      brightBlack: '#928374',
      brightRed: '#fb4934',
      brightGreen: '#b8bb26',
      brightYellow: '#fabd2f',
      brightBlue: '#83a598',
      brightMagenta: '#d3869b',
      brightCyan: '#8ec07c',
      brightWhite: '#fbf1c7',
    },
  },
  // High-contrast light themes (ANSI white/brightWhite stay dark enough to read on light backgrounds)
  {
    id: 'GitHub Light',
    name: 'GitHub Light',
    mode: 'light',
    theme: {
      background: '#ffffff',
      foreground: '#1f2328',
      cursor: '#0969da',
      cursorAccent: '#ffffff',
      selectionBackground: 'rgba(9, 105, 218, 0.2)',
      black: '#24292f',
      red: '#cf222e',
      green: '#116329',
      yellow: '#9a6700',
      blue: '#0969da',
      magenta: '#8250df',
      cyan: '#1b7c83',
      white: '#57606a',
      brightBlack: '#6e7781',
      brightRed: '#a40e26',
      brightGreen: '#1a7f37',
      brightYellow: '#7d4e00',
      brightBlue: '#218bff',
      brightMagenta: '#a475f9',
      brightCyan: '#3192aa',
      brightWhite: '#24292f',
    },
  },
  {
    id: 'Builtin Tango Light',
    name: 'Tango Light',
    mode: 'light',
    theme: {
      background: '#fafafa',
      foreground: '#18181b',
      cursor: '#18181b',
      cursorAccent: '#fafafa',
      selectionBackground: 'rgba(37, 99, 235, 0.2)',
      black: '#18181b',
      red: '#cc0000',
      green: '#2e7d32',
      yellow: '#a16207',
      blue: '#1d4ed8',
      magenta: '#7e22ce',
      cyan: '#0e7490',
      white: '#52525b',
      brightBlack: '#6b7280',
      brightRed: '#dc2626',
      brightGreen: '#16a34a',
      brightYellow: '#ca8a04',
      brightBlue: '#2563eb',
      brightMagenta: '#9333ea',
      brightCyan: '#0891b2',
      brightWhite: '#27272a',
    },
  },
  {
    id: 'Catppuccin Latte',
    name: 'Catppuccin Latte',
    mode: 'light',
    theme: {
      background: '#eff1f5',
      foreground: '#4c4f69',
      cursor: '#dc8a78',
      cursorAccent: '#eff1f5',
      selectionBackground: 'rgba(114, 135, 253, 0.22)',
      black: '#4c4f69',
      red: '#d20f39',
      green: '#40a02b',
      yellow: '#df8e1d',
      blue: '#1e66f5',
      magenta: '#8839ef',
      cyan: '#179299',
      white: '#5c5f77',
      brightBlack: '#6c6f85',
      brightRed: '#d20f39',
      brightGreen: '#40a02b',
      brightYellow: '#df8e1d',
      brightBlue: '#1e66f5',
      brightMagenta: '#ea76cb',
      brightCyan: '#04a5e5',
      brightWhite: '#4c4f69',
    },
  },
  {
    id: 'Solarized Light',
    name: 'Solarized Light',
    mode: 'light',
    theme: {
      background: '#fdf6e3',
      foreground: '#3b4a52',
      cursor: '#586e75',
      cursorAccent: '#fdf6e3',
      selectionBackground: 'rgba(38, 139, 210, 0.22)',
      black: '#073642',
      red: '#dc322f',
      green: '#5f7300',
      yellow: '#a17300',
      blue: '#268bd2',
      magenta: '#d33682',
      cyan: '#2aa198',
      white: '#586e75',
      brightBlack: '#657b83',
      brightRed: '#cb4b16',
      brightGreen: '#6c8000',
      brightYellow: '#b58900',
      brightBlue: '#268bd2',
      brightMagenta: '#6c71c4',
      brightCyan: '#2aa198',
      brightWhite: '#073642',
    },
  },
];

export function resolveTerminalTheme(
  isDarkMode: boolean,
  settings: TerminalVisualSettings
): ITheme {
  const targetId =
    isDarkMode || !settings.useSeparateLightTheme
      ? settings.darkTheme
      : settings.lightTheme;
  const exact = TERMINAL_THEME_PRESETS.find(
    (p) => p.id.toLowerCase() === targetId.trim().toLowerCase()
  );
  if (exact) return exact.theme;
  return (
    TERMINAL_THEME_PRESETS.find((p) => p.mode === (isDarkMode ? 'dark' : 'light'))?.theme ??
    TERMINAL_THEME_PRESETS[0].theme
  );
}
