import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Archive,
  Atom,
  Binary,
  BookOpen,
  Bookmark,
  Bot,
  Box,
  Boxes,
  Braces,
  Brain,
  Briefcase,
  Bug,
  Building2,
  ChartBar,
  ChevronDown,
  CircuitBoard,
  Cloud,
  Code,
  CodeXml,
  Compass,
  Container,
  Cpu,
  Crown,
  Database,
  FileCode2,
  Flag,
  Flame,
  FlaskConical,
  Folder,
  FolderCode,
  FolderGit2,
  FolderOpen,
  Gamepad2,
  GitBranch,
  GitFork,
  GitPullRequest,
  Globe,
  Hammer,
  HardDrive,
  Heart,
  Kanban,
  KeyRound,
  Laptop,
  Layers,
  LayoutGrid,
  Lock,
  Microscope,
  Monitor,
  Network,
  NotebookText,
  Orbit,
  Package,
  Palette,
  Plug,
  Radar,
  Radio,
  Rocket,
  ScrollText,
  Search,
  Server,
  Shield,
  Smartphone,
  Sparkles,
  Star,
  Tablet,
  Terminal,
  TrendingUp,
  Watch,
  Webhook,
  Wifi,
  Wrench,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { cn } from './ui';

export type IconCategory =
  | 'all'
  | 'code'
  | 'folders'
  | 'cloud'
  | 'ai'
  | 'product'
  | 'security';

export interface IconCatalogEntry {
  id: string;
  label: string;
  category: Exclude<IconCategory, 'all'>;
  keywords: string;
  icon: LucideIcon;
}

export const ICON_CATALOG: IconCatalogEntry[] = [
  // Code & Engineering
  { id: 'Code', label: 'Code', category: 'code', keywords: 'dev programming script', icon: Code },
  { id: 'CodeXml', label: 'Markup / XML', category: 'code', keywords: 'html xml frontend web', icon: CodeXml },
  { id: 'Terminal', label: 'Terminal', category: 'code', keywords: 'cli shell bash console', icon: Terminal },
  { id: 'GitBranch', label: 'Git Branch', category: 'code', keywords: 'git repo vcs branch', icon: GitBranch },
  { id: 'GitFork', label: 'Git Fork', category: 'code', keywords: 'git fork clone', icon: GitFork },
  { id: 'GitPullRequest', label: 'Pull Request', category: 'code', keywords: 'pr mr review merge', icon: GitPullRequest },
  { id: 'Braces', label: 'JSON / Braces', category: 'code', keywords: 'json api schema config', icon: Braces },
  { id: 'Bug', label: 'Bug / QA', category: 'code', keywords: 'debug test fix qa', icon: Bug },
  { id: 'Wrench', label: 'Wrench / Tools', category: 'code', keywords: 'utils tools build infra', icon: Wrench },
  { id: 'Hammer', label: 'Build / Hammer', category: 'code', keywords: 'compile build ci', icon: Hammer },
  { id: 'Cpu', label: 'CPU / Core', category: 'code', keywords: 'engine core system rust c', icon: Cpu },
  { id: 'CircuitBoard', label: 'Hardware / Chip', category: 'code', keywords: 'embedded hardware chip', icon: CircuitBoard },

  // Folders & Workspaces
  { id: 'Folder', label: 'Folder', category: 'folders', keywords: 'dir workspace group', icon: Folder },
  { id: 'FolderOpen', label: 'Open Folder', category: 'folders', keywords: 'group directory', icon: FolderOpen },
  { id: 'FolderGit2', label: 'Git Folder', category: 'folders', keywords: 'repo project git', icon: FolderGit2 },
  { id: 'FolderCode', label: 'Code Folder', category: 'folders', keywords: 'source src project', icon: FolderCode },
  { id: 'Layers', label: 'Layers / Stack', category: 'folders', keywords: 'fullstack platform stack', icon: Layers },
  { id: 'Boxes', label: 'Monorepo / Boxes', category: 'folders', keywords: 'monorepo modules packages', icon: Boxes },
  { id: 'Box', label: 'Module / Box', category: 'folders', keywords: 'component lib module', icon: Box },
  { id: 'Package', label: 'Package / SDK', category: 'folders', keywords: 'npm sdk crate library', icon: Package },
  { id: 'Archive', label: 'Archive', category: 'folders', keywords: 'legacy backup archive', icon: Archive },
  { id: 'Briefcase', label: 'Work / Business', category: 'folders', keywords: 'client company work', icon: Briefcase },
  { id: 'Building2', label: 'Org / Enterprise', category: 'folders', keywords: 'enterprise company team', icon: Building2 },
  { id: 'LayoutGrid', label: 'Dashboard / Grid', category: 'folders', keywords: 'apps suite portal', icon: LayoutGrid },
  { id: 'Kanban', label: 'Kanban / Plans', category: 'folders', keywords: 'board tasks sprint', icon: Kanban },

  // Cloud, Web & Infra
  { id: 'Globe', label: 'Web / Globe', category: 'cloud', keywords: 'site web internet public', icon: Globe },
  { id: 'Cloud', label: 'Cloud', category: 'cloud', keywords: 'aws gcp azure deploy', icon: Cloud },
  { id: 'Server', label: 'Server / Backend', category: 'cloud', keywords: 'api backend service host', icon: Server },
  { id: 'Database', label: 'Database', category: 'cloud', keywords: 'sql postgres redis storage', icon: Database },
  { id: 'HardDrive', label: 'Storage / Disk', category: 'cloud', keywords: 'drive volume files', icon: HardDrive },
  { id: 'Network', label: 'Network / Mesh', category: 'cloud', keywords: 'vpn tailscale rpc mesh', icon: Network },
  { id: 'Container', label: 'Container / Docker', category: 'cloud', keywords: 'docker k8s kubernetes', icon: Container },
  { id: 'Webhook', label: 'Webhook / Events', category: 'cloud', keywords: 'events hooks automation', icon: Webhook },
  { id: 'Plug', label: 'Plugin / MCP', category: 'cloud', keywords: 'integration mcp connector', icon: Plug },
  { id: 'Wifi', label: 'Wireless / Sync', category: 'cloud', keywords: 'remote sync lan', icon: Wifi },
  { id: 'Radio', label: 'Stream / Live', category: 'cloud', keywords: 'realtime stream broadcast', icon: Radio },

  // AI, Science & Data
  { id: 'Bot', label: 'AI Agent / Bot', category: 'ai', keywords: 'agent ai llm assistant', icon: Bot },
  { id: 'Sparkles', label: 'AI / Magic', category: 'ai', keywords: 'ai prompt refine magic', icon: Sparkles },
  { id: 'Brain', label: 'Intelligence / ML', category: 'ai', keywords: 'ml neural memory model', icon: Brain },
  { id: 'Atom', label: 'React / Science', category: 'ai', keywords: 'react science physics core', icon: Atom },
  { id: 'FlaskConical', label: 'Lab / Experiments', category: 'ai', keywords: 'lab prototype sandbox test', icon: FlaskConical },
  { id: 'ChartBar', label: 'Analytics / Charts', category: 'ai', keywords: 'data metrics bi analytics', icon: ChartBar },
  { id: 'TrendingUp', label: 'Finance / Growth', category: 'ai', keywords: 'finance metrics trading', icon: TrendingUp },
  { id: 'Activity', label: 'Monitor / Pulse', category: 'ai', keywords: 'health telemetry monitor', icon: Activity },
  { id: 'Radar', label: 'Radar / Search', category: 'ai', keywords: 'scan observability discovery', icon: Radar },
  { id: 'Microscope', label: 'Research', category: 'ai', keywords: 'research analysis inspect', icon: Microscope },
  { id: 'Binary', label: 'Data / Binary', category: 'ai', keywords: 'etl pipeline binary data', icon: Binary },
  { id: 'Orbit', label: 'Orbit / Platform', category: 'ai', keywords: 'ecosystem platform hub', icon: Orbit },

  // Product & Devices
  { id: 'Smartphone', label: 'Mobile / iOS', category: 'product', keywords: 'ios android mobile phone', icon: Smartphone },
  { id: 'Tablet', label: 'iPad / Tablet', category: 'product', keywords: 'ipad tablet mobile', icon: Tablet },
  { id: 'Laptop', label: 'Laptop / macOS', category: 'product', keywords: 'mac desktop laptop app', icon: Laptop },
  { id: 'Monitor', label: 'Desktop / Screen', category: 'product', keywords: 'desktop gui window app', icon: Monitor },
  { id: 'Watch', label: 'Wearable / Watch', category: 'product', keywords: 'watchos wearable', icon: Watch },
  { id: 'Gamepad2', label: 'Game / Play', category: 'product', keywords: 'game interactive engine', icon: Gamepad2 },
  { id: 'Palette', label: 'Design / UI', category: 'product', keywords: 'design system theme ui ux', icon: Palette },
  { id: 'Compass', label: 'Explore / Guide', category: 'product', keywords: 'navigation explore roadmap', icon: Compass },
  { id: 'Rocket', label: 'Launch / Ship', category: 'product', keywords: 'deploy release ship startup', icon: Rocket },
  { id: 'Flame', label: 'Hot / Core', category: 'product', keywords: 'priority hot fast flame', icon: Flame },
  { id: 'Zap', label: 'Fast / Lightning', category: 'product', keywords: 'speed performance quick', icon: Zap },

  // Security & Docs
  { id: 'Shield', label: 'Security / Shield', category: 'security', keywords: 'auth security guard policy', icon: Shield },
  { id: 'Lock', label: 'Private / Lock', category: 'security', keywords: 'secret private vault auth', icon: Lock },
  { id: 'KeyRound', label: 'Keys / Credentials', category: 'security', keywords: 'token key oauth ssh', icon: KeyRound },
  { id: 'FileCode2', label: 'Source File', category: 'security', keywords: 'file script snippet', icon: FileCode2 },
  { id: 'BookOpen', label: 'Docs / Guide', category: 'security', keywords: 'docs wiki handbook', icon: BookOpen },
  { id: 'NotebookText', label: 'Notes / Spec', category: 'security', keywords: 'notes spec adr journal', icon: NotebookText },
  { id: 'ScrollText', label: 'Logs / Script', category: 'security', keywords: 'log script manifesto', icon: ScrollText },
  { id: 'Bookmark', label: 'Bookmark / Saved', category: 'security', keywords: 'pinned saved bookmark', icon: Bookmark },
  { id: 'Flag', label: 'Flag / Milestone', category: 'security', keywords: 'feature flag milestone', icon: Flag },
  { id: 'Star', label: 'Star / Favorite', category: 'security', keywords: 'favorite important star', icon: Star },
  { id: 'Heart', label: 'Personal / Pet', category: 'security', keywords: 'personal favorite love', icon: Heart },
  { id: 'Crown', label: 'Flagship / Main', category: 'security', keywords: 'primary flagship main', icon: Crown },
];

const ENTRY_BY_KEY = new Map<string, IconCatalogEntry>();
for (const entry of ICON_CATALOG) {
  ENTRY_BY_KEY.set(entry.id.toLowerCase(), entry);
  ENTRY_BY_KEY.set(entry.id.toLowerCase().replace(/[^a-z0-9]/g, ''), entry);
  const noDigits = entry.id.toLowerCase().replace(/[0-9]+$/g, '');
  if (!ENTRY_BY_KEY.has(noDigits)) ENTRY_BY_KEY.set(noDigits, entry);
}

/** Extract a display/catalog icon identifier from either a string or an orca-new RepoIcon object. */
export function extractRepoIconName(raw: unknown): string {
  if (!raw) return '';
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    if (rec.type === 'lucide' && typeof rec.name === 'string') return rec.name.trim();
    if (rec.type === 'letters' && typeof rec.text === 'string') return rec.text.trim();
  }
  return '';
}

/** Convert an icon picker value to orca-new's wire RepoIcon payload ({ type: 'lucide', name } | null). */
export function toHostRepoIcon(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.toLowerCase().replace(/[^a-z0-9]/g, '');
  const matched = ENTRY_BY_KEY.get(trimmed.toLowerCase()) ?? ENTRY_BY_KEY.get(normalized);
  if (matched) {
    return { type: 'lucide', name: matched.id };
  }
  if (/^[A-Za-z][A-Za-z0-9]{2,39}$/.test(trimmed)) {
    return { type: 'lucide', name: trimmed };
  }
  const letters = Array.from(trimmed)
    .filter((ch) => /[A-Za-z0-9]/.test(ch))
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return letters ? { type: 'letters', text: letters } : null;
}

export function getIconByName(name?: unknown): LucideIcon | null {
  const str = extractRepoIconName(name);
  if (!str) return null;
  const raw = str.toLowerCase();
  const entry =
    ENTRY_BY_KEY.get(raw) ?? ENTRY_BY_KEY.get(raw.replace(/[^a-z0-9]/g, '')) ?? null;
  return entry?.icon ?? null;
}

export function DynamicIcon({
  name,
  className = 'w-3.5 h-3.5',
  style,
  fallback: Fallback,
}: {
  name?: unknown;
  className?: string;
  style?: React.CSSProperties;
  fallback?: LucideIcon;
}) {
  if (name && typeof name === 'object') {
    const rec = name as Record<string, unknown>;
    if (rec.type === 'image' && typeof rec.src === 'string' && rec.src) {
      return (
        <img
          src={rec.src}
          alt=""
          className={cn(className, 'rounded-[3px] object-cover')}
          style={style}
          draggable={false}
        />
      );
    }
    if (rec.type === 'letters' && typeof rec.text === 'string' && rec.text.trim()) {
      return (
        <span
          className={cn(
            'inline-flex items-center justify-center rounded-[4px] font-bold leading-none text-[9px] shrink-0 select-none',
            className
          )}
          style={style}
        >
          {rec.text.trim().slice(0, 2).toUpperCase()}
        </span>
      );
    }
  }
  const Icon = getIconByName(name) ?? Fallback ?? null;
  if (!Icon) return null;
  return <Icon className={className} style={style} />;
}

const CATEGORY_TABS: Array<{ id: IconCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'code', label: 'Code' },
  { id: 'folders', label: 'Workspaces' },
  { id: 'cloud', label: 'Cloud' },
  { id: 'ai', label: 'AI' },
  { id: 'product', label: 'Product' },
  { id: 'security', label: 'Docs & Sec' },
];

export interface IconPickerInputProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  disabled?: boolean;
  fallbackIcon?: LucideIcon;
  accentColor?: string | null;
  className?: string;
}

/**
 * Input + searchable vector Icon Picker popover (pure Lucide icons, zero built-in emojis).
 */
export function IconPickerInput({
  value,
  onChange,
  placeholder = 'Select icon…',
  disabled = false,
  fallbackIcon = FolderOpen,
  accentColor,
  className,
}: IconPickerInputProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<IconCategory>('all');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => searchRef.current?.focus(), 30);
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ICON_CATALOG.filter((entry) => {
      if (category !== 'all' && entry.category !== category) return false;
      if (!q) return true;
      return (
        entry.id.toLowerCase().includes(q) ||
        entry.label.toLowerCase().includes(q) ||
        entry.keywords.toLowerCase().includes(q)
      );
    });
  }, [search, category]);

  const SelectedIcon = getIconByName(value) ?? fallbackIcon;

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen((v) => !v)}
          aria-label="Choose icon"
          className={cn(
            'h-9 px-2.5 rounded-[9px] bg-surface border border-border flex items-center gap-1.5 text-foreground hover:bg-card cursor-pointer transition-colors shrink-0 disabled:opacity-45',
            open && 'ring-2 ring-ring/40 border-foreground/35'
          )}
        >
          <SelectedIcon
            className="w-4 h-4 shrink-0"
            style={accentColor ? { color: accentColor } : undefined}
          />
          <ChevronDown className="w-3 h-3 text-muted-foreground" />
        </button>

        <div className="relative flex-1 min-w-0">
          <input
            type="text"
            value={value}
            disabled={disabled}
            onFocus={() => setOpen(true)}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className="w-full h-9 pl-2.5 pr-7 rounded-[9px] bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 disabled:opacity-45"
          />
          {value && !disabled && (
            <button
              type="button"
              aria-label="Clear icon"
              onClick={() => onChange('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {open && (
        <div className="absolute left-0 top-full mt-1.5 w-[min(340px,calc(100vw-2.5rem))] rounded-[14px] orca-popover p-3 z-50 animate-orca-in space-y-2.5">
          {/* Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${ICON_CATALOG.length} vector icons…`}
              className="w-full h-8 pl-8 pr-7 rounded-[8px] bg-surface border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear icon search"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Category Filter Chips */}
          <div className="flex items-center gap-1 overflow-x-auto orca-scroll pb-0.5">
            {CATEGORY_TABS.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={cn(
                  'px-2 py-1 rounded-[7px] text-[10.5px] font-medium shrink-0 cursor-pointer transition-colors',
                  category === cat.id
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-surface/70 text-muted-foreground hover:text-foreground'
                )}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* Icon Grid */}
          <div className="grid grid-cols-6 gap-1 max-h-52 overflow-y-auto orca-scroll pr-0.5">
            {filtered.length === 0 ? (
              <div className="col-span-6 py-6 text-center text-xs text-muted-foreground">
                No matching icons
              </div>
            ) : (
              filtered.map((entry) => {
                const Icon = entry.icon;
                const active =
                  value.trim().toLowerCase() === entry.id.toLowerCase();
                return (
                  <button
                    key={entry.id}
                    type="button"
                    title={`${entry.label} (${entry.id})`}
                    aria-label={entry.label}
                    onClick={() => {
                      onChange(entry.id);
                      setOpen(false);
                    }}
                    className={cn(
                      'h-10 rounded-[9px] flex items-center justify-center border transition-all cursor-pointer',
                      active
                        ? 'bg-card border-foreground/50 text-foreground ring-1 ring-ring/40 shadow-xs'
                        : 'bg-surface/40 border-transparent text-foreground/80 hover:bg-surface hover:border-border hover:text-foreground'
                    )}
                  >
                    <Icon
                      className="w-4 h-4"
                      style={active && accentColor ? { color: accentColor } : undefined}
                    />
                  </button>
                );
              })
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/70 text-[10.5px] text-muted-foreground">
            <span className="font-mono truncate">
              {value ? `Selected: ${value}` : 'Default icon'}
            </span>
            {value && (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setOpen(false);
                }}
                className="text-foreground hover:underline cursor-pointer shrink-0"
              >
                Reset to default
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
