import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronRight,
  Cpu,
  ExternalLink,
  Gauge,
  HardDrive,
  Pause,
  Play,
  Radio,
  Search,
  Server,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  monitorApi,
  terminalApi,
  workspacesApi,
  type HostMemorySnapshot,
  type HostStatsSummary,
  type HostWorktreeMemory,
  type ListeningPortInfo,
} from '@/rpc';
import { useConnectionStore, useUiStore, useWorkspaceStore } from '@/state';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  IconButton,
  LoadingState,
  Modal,
  SegmentedControl,
  StatusDot,
  cn,
} from '@/components/ui';
import { PageFrame } from '../PageShell';

type MonitorTab = 'overview' | 'workspaces' | 'ports';
type SortKey = 'memory' | 'cpu' | 'name';

interface TimelinePoint {
  ts: number;
  hostMemPct: number;
  hostLoadPct: number;
  orcaCpu: number;
  orcaMemBytes: number;
}

const MAX_TIMELINE_POINTS = 60;

function formatBytes(bytes: number | undefined | null): string {
  const n = typeof bytes === 'number' && Number.isFinite(bytes) && bytes >= 0 ? bytes : 0;
  if (n < 1024) return `${Math.round(n)} B`;
  const kb = n / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

function formatCpu(cpu: number | undefined | null): string {
  const n = typeof cpu === 'number' && Number.isFinite(cpu) && cpu >= 0 ? cpu : 0;
  return `${n >= 100 ? Math.round(n) : n.toFixed(1)}%`;
}

function formatDurationMs(ms: number | undefined | null): string {
  const n = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : 0;
  const totalMin = Math.floor(n / 60_000);
  if (totalMin < 60) return `${totalMin}m`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hrs < 48) return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h`;
}

function LiveAreaChart({
  values,
  max,
  color,
  height = 88,
  label,
  currentLabel,
  subLabel,
}: {
  values: number[];
  max?: number;
  color: string;
  height?: number;
  label: string;
  currentLabel: string;
  subLabel?: string;
}) {
  const pts = values.length >= 2 ? values : values.length === 1 ? [values[0], values[0]] : [0, 0];
  const ceiling = Math.max(max ?? Math.max(...pts, 1), 1);
  const width = 320;
  const padY = 6;
  const usableH = height - padY * 2;

  const coords = pts.map((v, i) => {
    const x = (i / Math.max(pts.length - 1, 1)) * width;
    const ratio = Math.max(0, Math.min(1, v / ceiling));
    const y = padY + usableH * (1 - ratio);
    return { x, y };
  });

  const lineD = coords.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaD = `${lineD} L${width},${height} L0,${height} Z`;
  const gradId = `orca-grad-${label.replace(/[^a-z0-9]/gi, '').toLowerCase()}`;

  return (
    <div className="orca-card rounded-2xl p-4 space-y-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-foreground">{label}</div>
          {subLabel && <div className="text-[11px] text-muted-foreground">{subLabel}</div>}
        </div>
        <div className="text-sm font-semibold font-mono text-foreground orca-tabular shrink-0">
          {currentLabel}
        </div>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="w-full overflow-visible"
        style={{ height }}
        role="img"
        aria-label={`${label}: ${currentLabel}`}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line x1="0" y1={height * 0.5} x2={width} y2={height * 0.5} stroke="var(--border)" strokeDasharray="3 3" />
        <path d={areaD} fill={`url(#${gradId})`} />
        <path d={lineD} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

function MiniSparkline({ values, color = 'var(--unread)' }: { values: number[]; color?: string }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const w = 72;
  const h = 22;
  const d = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - 2 - (Math.max(0, v) / max) * (h - 4);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-[72px] h-[22px] shrink-0" aria-hidden="true">
      <path d={d} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function MonitorPage() {
  const hostInfo = useConnectionStore((s) => s.hostInfo);
  const pairing = useConnectionStore((s) => s.pairing);
  const connStatus = useConnectionStore((s) => s.status);
  const selectWorktree = useWorkspaceStore((s) => s.selectWorktree);
  const setActiveView = useUiStore((s) => s.setActiveView);

  const [tab, setTab] = useState<MonitorTab>('overview');
  const [live, setLive] = useState(true);
  const [intervalMs, setIntervalMs] = useState<2000 | 5000 | 10000>(2000);
  const [snapshot, setSnapshot] = useState<HostMemorySnapshot | null>(null);
  const [stats, setStats] = useState<HostStatsSummary | null>(null);
  const [ports, setPorts] = useState<ListeningPortInfo[]>([]);
  const [timeline, setTimeline] = useState<TimelinePoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [sortBy, setSortBy] = useState<SortKey>('memory');
  const [filter, setFilter] = useState('');
  const [expandedWorktrees, setExpandedWorktrees] = useState<Record<string, boolean>>({});
  const [killTarget, setKillTarget] = useState<
    | { kind: 'terminal'; sessionId: string; label: string; pid: number }
    | { kind: 'port'; pid: number; port: number; processName: string }
    | null
  >(null);
  const [killBusy, setKillBusy] = useState(false);

  const inFlightRef = useRef(false);

  const hostLabel =
    hostInfo?.hostname ||
    pairing?.hostDescriptor?.hostname ||
    pairing?.hostLabel ||
    'Remote Nexora Host';

  const sampleOnce = useCallback(async (includePortsAndStats = false) => {
    if (connStatus !== 'connected' || inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const mem = await monitorApi.getMemorySnapshot();
      setSnapshot(mem);
      setError(null);

      const cores = Math.max(mem.host?.cpuCoreCount || 1, 1);
      const loadPct = Math.min(200, ((mem.host?.loadAverage1m ?? 0) / cores) * 100);
      const point: TimelinePoint = {
        ts: mem.collectedAt || Date.now(),
        hostMemPct: mem.host?.memoryUsagePercent ?? 0,
        hostLoadPct: loadPct,
        orcaCpu: mem.totalCpu ?? 0,
        orcaMemBytes: mem.totalMemory ?? 0,
      };
      setTimeline((prev) => {
        const next = [...prev, point];
        return next.length > MAX_TIMELINE_POINTS ? next.slice(-MAX_TIMELINE_POINTS) : next;
      });

      if (includePortsAndStats) {
        const [st, pt] = await Promise.all([
          monitorApi.getStatsSummary().catch(() => null),
          workspacesApi.ports({}).catch(() => []),
        ]);
        if (st) setStats(st);
        if (Array.isArray(pt)) setPorts(pt);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to collect host telemetry');
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, [connStatus]);

  // Initial load
  useEffect(() => {
    void sampleOnce(true);
  }, [sampleOnce]);

  // Live polling loop
  useEffect(() => {
    if (!live || connStatus !== 'connected') return;
    let tick = 0;
    const timer = setInterval(() => {
      tick += 1;
      void sampleOnce(tick % 5 === 0 || tab === 'ports');
    }, intervalMs);
    return () => clearInterval(timer);
  }, [live, intervalMs, connStatus, sampleOnce, tab]);

  const handleConfirmKill = async () => {
    if (!killTarget) return;
    setKillBusy(true);
    try {
      if (killTarget.kind === 'terminal') {
        await terminalApi.close(killTarget.sessionId);
      } else {
        await workspacesApi.killPort(killTarget.pid, killTarget.port);
      }
      nativeBridge.haptic('warning');
      setKillTarget(null);
      await sampleOnce(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to terminate process');
    } finally {
      setKillBusy(false);
    }
  };

  const health = useMemo<{ label: string; variant: 'success' | 'warning' | 'danger'; dot: 'connected' | 'working' | 'error' }>(() => {
    if (!snapshot) return { label: 'Connecting', variant: 'warning', dot: 'working' };
    const memPct = snapshot.host?.memoryUsagePercent ?? 0;
    const loadRatio = (snapshot.host?.loadAverage1m ?? 0) / Math.max(snapshot.host?.cpuCoreCount || 1, 1);
    if (memPct >= 88 || loadRatio >= 1.5) {
      return { label: 'High Pressure', variant: 'danger', dot: 'error' };
    }
    if (memPct >= 72 || loadRatio >= 0.9) {
      return { label: 'Busy', variant: 'warning', dot: 'working' };
    }
    return { label: 'Healthy', variant: 'success', dot: 'connected' };
  }, [snapshot]);

  const sortedWorktrees = useMemo<HostWorktreeMemory[]>(() => {
    const list = snapshot?.worktrees ?? [];
    const q = filter.trim().toLowerCase();
    const filtered = q
      ? list.filter((w) =>
          `${w.repoName} ${w.worktreeName} ${w.sessions.map((s) => `${s.label ?? ''} ${s.pid}`).join(' ')}`
            .toLowerCase()
            .includes(q)
        )
      : list;
    return [...filtered].sort((a, b) => {
      if (sortBy === 'cpu') return (b.cpu ?? 0) - (a.cpu ?? 0);
      if (sortBy === 'name') return `${a.repoName}/${a.worktreeName}`.localeCompare(`${b.repoName}/${b.worktreeName}`);
      return (b.memory ?? 0) - (a.memory ?? 0);
    });
  }, [snapshot, filter, sortBy]);

  const filteredPorts = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return ports;
    return ports.filter((p) =>
      `${p.port} ${p.pid} ${p.processName ?? ''} ${p.command ?? ''} ${p.address ?? ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [ports, filter]);

  const totalSessions = (snapshot?.worktrees ?? []).reduce(
    (acc, w) => acc + w.sessions.length + (w.chats?.length ?? 0),
    0
  );

  const breakdownRows = useMemo(() => {
    if (!snapshot) return [];
    const wtMem = snapshot.worktrees.reduce((acc, w) => acc + (w.memory || 0), 0);
    const wtCpu = snapshot.worktrees.reduce((acc, w) => acc + (w.cpu || 0), 0);
    const rows = [
      { label: 'Worktrees & Terminals', memory: wtMem, cpu: wtCpu, color: 'var(--unread)' },
      { label: 'Nexora Main / Daemon', memory: snapshot.app?.main?.memory ?? 0, cpu: snapshot.app?.main?.cpu ?? 0, color: 'var(--ai-action)' },
      { label: 'Nexora Renderer UI', memory: snapshot.app?.renderer?.memory ?? 0, cpu: snapshot.app?.renderer?.cpu ?? 0, color: 'var(--success)' },
      { label: 'Agent Processes', memory: snapshot.agentProcesses?.memory ?? 0, cpu: snapshot.agentProcesses?.cpu ?? 0, color: 'var(--warning)' },
      { label: 'Embedded Browser', memory: snapshot.browserProcesses?.memory ?? 0, cpu: snapshot.browserProcesses?.cpu ?? 0, color: 'var(--agent-question)' },
      { label: 'Other Helpers', memory: snapshot.app?.other?.memory ?? 0, cpu: snapshot.app?.other?.cpu ?? 0, color: 'var(--muted-foreground)' },
    ].filter((r) => r.memory > 0 || r.cpu > 0);
    const denom = Math.max(rows.reduce((a, r) => a + r.memory, 0), 1);
    return rows.map((r) => ({ ...r, sharePct: (r.memory / denom) * 100 }));
  }, [snapshot]);

  const appHistoryBytes = snapshot?.app?.history ?? [];
  const orcaMemSeries =
    timeline.length >= 2
      ? timeline.map((p) => p.orcaMemBytes / (1024 * 1024))
      : appHistoryBytes.map((b) => b / (1024 * 1024));

  return (
    <PageFrame
      title="Activity Monitor"
      subtitle={`Live system telemetry, workspaces, processes & ports on ${hostLabel}`}
      icon={<Gauge className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void sampleOnce(true)}
      onClearError={() => setError(null)}
      actions={
        <div className="flex items-center gap-1.5">
          <Badge variant={health.variant} className="gap-1.5">
            <StatusDot kind={health.dot} pulse={live} size="xs" />
            <span>{health.label}</span>
          </Badge>
          <select
            aria-label="Polling interval"
            value={intervalMs}
            onChange={(e) => setIntervalMs(Number(e.target.value) as 2000 | 5000 | 10000)}
            className="h-7 px-2 rounded-[7px] bg-surface border border-border text-[11px] font-mono text-foreground"
          >
            <option value={2000}>2s</option>
            <option value={5000}>5s</option>
            <option value={10000}>10s</option>
          </select>
          <Button
            size="xs"
            variant={live ? 'secondary' : 'primary'}
            icon={live ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            onClick={() => {
              nativeBridge.haptic('light');
              setLive((v) => !v);
            }}
          >
            {live ? 'Pause' : 'Resume'}
          </Button>
        </div>
      }
      toolbar={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedControl<MonitorTab>
            value={tab}
            onChange={setTab}
            options={[
              { value: 'overview', label: 'Overview', icon: <Activity className="w-3.5 h-3.5" /> },
              {
                value: 'workspaces',
                label: 'Workspaces & PIDs',
                icon: <Terminal className="w-3.5 h-3.5" />,
                badge: totalSessions,
              },
              {
                value: 'ports',
                label: 'Listening Ports',
                icon: <Radio className="w-3.5 h-3.5" />,
                badge: ports.length,
              },
            ]}
          />
          {snapshot?.collectedAt && (
            <span className="text-[11px] font-mono text-muted-foreground orca-tabular">
              Updated {new Date(snapshot.collectedAt).toLocaleTimeString()} ·{' '}
              {snapshot.processMemoryMetric ?? 'footprint'}
            </span>
          )}
        </div>
      }
    >
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 sm:p-6">
        <div className="max-w-5xl mx-auto space-y-5">
          {loading && !snapshot ? (
            <LoadingState label="Sampling remote host performance…" />
          ) : !snapshot ? (
            <EmptyState
              icon={<Server className="w-5 h-5" />}
              title="No host telemetry yet"
              description="Connect to a remote Nexora host to monitor live CPU, RAM, processes, and listening ports."
              action={
                <Button size="sm" variant="primary" onClick={() => void sampleOnce(true)}>
                  Retry Sampling
                </Button>
              }
            />
          ) : (
            <>
              {/* Top 4 KPI Summary Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="orca-card rounded-2xl p-4 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Host Memory</span>
                    <HardDrive className="w-3.5 h-3.5" />
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-lg font-semibold tracking-tight text-foreground orca-tabular">
                      {Math.round(snapshot.host?.memoryUsagePercent ?? 0)}%
                    </span>
                    <span className="text-[11px] font-mono text-muted-foreground orca-tabular">
                      {formatBytes(snapshot.host?.usedMemory)} / {formatBytes(snapshot.host?.totalMemory)}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-surface overflow-hidden">
                    <div
                      className={cn(
                        'h-full rounded-full transition-all duration-300',
                        (snapshot.host?.memoryUsagePercent ?? 0) >= 85
                          ? 'bg-destructive'
                          : (snapshot.host?.memoryUsagePercent ?? 0) >= 70
                            ? 'bg-warning'
                            : 'bg-success'
                      )}
                      style={{ width: `${Math.min(100, snapshot.host?.memoryUsagePercent ?? 0)}%` }}
                    />
                  </div>
                  <div className="text-[10.5px] text-muted-foreground orca-tabular">
                    Available: {formatBytes(snapshot.host?.availableMemory)}
                  </div>
                </div>

                <div className="orca-card rounded-2xl p-4 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Host CPU Load (1m)</span>
                    <Cpu className="w-3.5 h-3.5" />
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-lg font-semibold tracking-tight text-foreground orca-tabular">
                      {(snapshot.host?.loadAverage1m ?? 0).toFixed(2)}
                    </span>
                    <span className="text-[11px] font-mono text-muted-foreground orca-tabular">
                      {snapshot.host?.cpuCoreCount ?? 1} cores
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-surface overflow-hidden">
                    <div
                      className="h-full rounded-full bg-unread transition-all duration-300"
                      style={{
                        width: `${Math.min(
                          100,
                          ((snapshot.host?.loadAverage1m ?? 0) /
                            Math.max(snapshot.host?.cpuCoreCount || 1, 1)) *
                            100
                        )}%`,
                      }}
                    />
                  </div>
                  <div className="text-[10.5px] text-muted-foreground orca-tabular">
                    {Math.round(
                      ((snapshot.host?.loadAverage1m ?? 0) /
                        Math.max(snapshot.host?.cpuCoreCount || 1, 1)) *
                        100
                    )}
                    % of core capacity
                  </div>
                </div>

                <div className="orca-card rounded-2xl p-4 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Nexora Footprint</span>
                    <Server className="w-3.5 h-3.5" />
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-lg font-semibold tracking-tight text-foreground orca-tabular">
                      {formatBytes(snapshot.totalMemory)}
                    </span>
                    <span className="text-[11px] font-mono text-muted-foreground orca-tabular">
                      {formatCpu(snapshot.totalCpu)} CPU
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-surface overflow-hidden">
                    <div
                      className="h-full rounded-full bg-ai-action transition-all duration-300"
                      style={{
                        width: `${Math.min(
                          100,
                          ((snapshot.totalMemory ?? 0) / Math.max(snapshot.host?.totalMemory || 1, 1)) *
                            100
                        )}%`,
                      }}
                    />
                  </div>
                  <div className="text-[10.5px] text-muted-foreground orca-tabular">
                    {snapshot.worktrees.length} active worktrees · {totalSessions} sessions
                  </div>
                </div>

                <div className="orca-card rounded-2xl p-4 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Active Ports</span>
                    <Radio className="w-3.5 h-3.5" />
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-lg font-semibold tracking-tight text-foreground orca-tabular">
                      {ports.length}
                    </span>
                    <span className="text-[11px] font-mono text-muted-foreground">
                      TCP listeners
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {ports.slice(0, 4).map((p) => (
                      <Badge key={`${p.pid}-${p.port}`} variant="outline" className="font-mono text-[10px]">
                        :{p.port}
                      </Badge>
                    ))}
                    {ports.length === 0 && (
                      <span className="text-[10.5px] text-muted-foreground">None detected</span>
                    )}
                  </div>
                </div>
              </div>

              {tab === 'overview' && (
                <>
                  {/* Live Charts */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    <LiveAreaChart
                      label="Host Memory Pressure"
                      subLabel={`${formatBytes(snapshot.host?.usedMemory)} used of ${formatBytes(snapshot.host?.totalMemory)}`}
                      currentLabel={`${Math.round(snapshot.host?.memoryUsagePercent ?? 0)}%`}
                      values={timeline.map((p) => p.hostMemPct)}
                      max={100}
                      color="var(--unread)"
                    />
                    <LiveAreaChart
                      label="Nexora Memory Footprint"
                      subLabel={`CPU ${formatCpu(snapshot.totalCpu)} across ${totalSessions} live sessions`}
                      currentLabel={formatBytes(snapshot.totalMemory)}
                      values={orcaMemSeries}
                      color="var(--ai-action)"
                    />
                  </div>

                  {/* Memory Breakdown */}
                  <div className="orca-card rounded-2xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-border bg-sidebar/40 flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-semibold text-foreground">
                          Nexora Process Breakdown
                        </h3>
                        <p className="text-[11px] text-muted-foreground">
                          Live CPU and memory distribution across host subsystems
                        </p>
                      </div>
                      <span className="font-mono text-xs font-semibold text-foreground orca-tabular">
                        {formatBytes(snapshot.totalMemory)}
                      </span>
                    </div>

                    <div className="p-4 space-y-3.5">
                      {/* Stacked bar */}
                      <div className="h-2.5 rounded-full bg-surface overflow-hidden flex gap-px">
                        {breakdownRows.map((row) => (
                          <div
                            key={row.label}
                            style={{
                              width: `${Math.max(row.sharePct, 1.5)}%`,
                              backgroundColor: row.color,
                            }}
                            title={`${row.label}: ${formatBytes(row.memory)}`}
                          />
                        ))}
                      </div>

                      <div className="divide-y divide-border/70">
                        {breakdownRows.map((row) => (
                          <div
                            key={row.label}
                            className="flex items-center justify-between gap-3 py-2 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: row.color }}
                              />
                              <span className="font-medium text-foreground truncate">
                                {row.label}
                              </span>
                            </div>
                            <div className="flex items-center gap-4 font-mono text-[11px] orca-tabular shrink-0">
                              <span className="text-muted-foreground w-14 text-right">
                                {formatCpu(row.cpu)}
                              </span>
                              <span className="text-foreground font-medium w-20 text-right">
                                {formatBytes(row.memory)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Lifetime Host Stats */}
                  {stats && (
                    <div className="orca-card rounded-2xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div className="space-y-0.5">
                        <div className="text-[10.5px] text-muted-foreground">Agents Spawned</div>
                        <div className="text-base font-semibold text-foreground orca-tabular">
                          {stats.totalAgentsSpawned ?? 0}
                        </div>
                      </div>
                      <div className="space-y-0.5">
                        <div className="text-[10.5px] text-muted-foreground">PRs Created</div>
                        <div className="text-base font-semibold text-foreground orca-tabular">
                          {stats.totalPRsCreated ?? 0}
                        </div>
                      </div>
                      <div className="space-y-0.5">
                        <div className="text-[10.5px] text-muted-foreground">Total Agent Time</div>
                        <div className="text-base font-semibold text-foreground orca-tabular">
                          {formatDurationMs(stats.totalAgentTimeMs)}
                        </div>
                      </div>
                      <div className="space-y-0.5">
                        <div className="text-[10.5px] text-muted-foreground">Tracking Since</div>
                        <div className="text-xs font-medium text-foreground orca-tabular mt-1">
                          {stats.firstEventAt
                            ? new Date(stats.firstEventAt).toLocaleDateString()
                            : '—'}
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}

              {tab === 'workspaces' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                        placeholder="Filter worktrees, labels, or PIDs…"
                        className="w-full h-8 pl-8 pr-3 rounded-[8px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                      />
                    </div>
                    <SegmentedControl<SortKey>
                      size="sm"
                      value={sortBy}
                      onChange={setSortBy}
                      options={[
                        { value: 'memory', label: 'By RAM' },
                        { value: 'cpu', label: 'By CPU' },
                        { value: 'name', label: 'By Name' },
                      ]}
                    />
                  </div>

                  {sortedWorktrees.length === 0 ? (
                    <EmptyState
                      compact
                      icon={<Terminal className="w-4 h-4" />}
                      title="No active worktree processes"
                      description="Spawn a terminal or AI agent in any worktree to inspect its live CPU and RAM here."
                    />
                  ) : (
                    <div className="orca-card rounded-2xl divide-y divide-border overflow-hidden">
                      {sortedWorktrees.map((wt) => {
                        const expanded = Boolean(expandedWorktrees[wt.worktreeId]);
                        const maxMem = Math.max(snapshot.totalMemory || 1, 1);
                        const share = Math.min(100, ((wt.memory || 0) / maxMem) * 100);
                        const procCount = wt.sessions.length + (wt.chats?.length ?? 0);
                        return (
                          <div key={wt.worktreeId}>
                            <div className="flex items-center gap-2.5 px-4 py-3">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedWorktrees((prev) => ({
                                    ...prev,
                                    [wt.worktreeId]: !prev[wt.worktreeId],
                                  }))
                                }
                                aria-expanded={expanded}
                                className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                              >
                                {expanded ? (
                                  <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-semibold text-foreground truncate">
                                      {wt.repoName}
                                    </span>
                                    <span className="text-muted-foreground">/</span>
                                    <span className="text-xs font-mono text-foreground/90 truncate">
                                      {wt.worktreeName}
                                    </span>
                                    <Badge variant="neutral" className="text-[10px] orca-tabular">
                                      {procCount}
                                    </Badge>
                                  </div>
                                  <div className="mt-1.5 h-1 rounded-full bg-surface overflow-hidden max-w-xs">
                                    <div
                                      className="h-full rounded-full bg-unread"
                                      style={{ width: `${Math.max(share, 2)}%` }}
                                    />
                                  </div>
                                </div>

                                <div className="hidden sm:block">
                                  <MiniSparkline values={wt.history ?? []} />
                                </div>

                                <div className="flex items-center gap-3 font-mono text-[11px] orca-tabular shrink-0">
                                  <span
                                    className={cn(
                                      'w-14 text-right',
                                      (wt.cpu ?? 0) >= 50 ? 'text-warning font-semibold' : 'text-muted-foreground'
                                    )}
                                  >
                                    {formatCpu(wt.cpu)}
                                  </span>
                                  <span className="w-20 text-right font-semibold text-foreground">
                                    {formatBytes(wt.memory)}
                                  </span>
                                </div>
                              </button>

                              <IconButton
                                label={`Open ${wt.worktreeName} in Workbench`}
                                size="xs"
                                onClick={() => {
                                  selectWorktree(wt.worktreeId);
                                  setActiveView('workbench');
                                }}
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </IconButton>
                            </div>

                            {expanded && (
                              <div className="px-4 pb-3 pt-1.5 bg-sidebar/30 border-t border-border/60 space-y-1.5">
                                {wt.sessions.map((s) => (
                                  <div
                                    key={s.sessionId}
                                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-[9px] bg-card border border-border text-xs"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <Terminal className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                                      <span className="font-medium text-foreground truncate">
                                        {s.label || `Terminal (${s.sessionId.slice(0, 8)})`}
                                      </span>
                                      <Badge variant="outline" className="font-mono text-[10px]">
                                        PID {s.pid}
                                      </Badge>
                                    </div>
                                    <div className="flex items-center gap-3 shrink-0">
                                      <span className="font-mono text-[11px] text-muted-foreground orca-tabular">
                                        {formatCpu(s.cpu)} · {formatBytes(s.memory)}
                                      </span>
                                      <IconButton
                                        label={`Kill terminal PID ${s.pid}`}
                                        size="xs"
                                        onClick={() =>
                                          setKillTarget({
                                            kind: 'terminal',
                                            sessionId: s.sessionId,
                                            label: s.label || `Terminal PID ${s.pid}`,
                                            pid: s.pid,
                                          })
                                        }
                                      >
                                        <Square className="w-3 h-3 text-destructive" />
                                      </IconButton>
                                    </div>
                                  </div>
                                ))}

                                {(wt.chats ?? []).map((c) => (
                                  <div
                                    key={c.agentSessionId}
                                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-[9px] bg-card border border-border text-xs"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <Bot className="w-3.5 h-3.5 text-ai-action shrink-0" />
                                      <span className="font-medium text-foreground truncate">
                                        {c.name || `${c.agent} chat`}
                                      </span>
                                      <Badge variant="ai" className="text-[10px]">
                                        {c.agent}
                                      </Badge>
                                    </div>
                                    <span className="font-mono text-[11px] text-muted-foreground orca-tabular shrink-0">
                                      {formatCpu(c.cpu)} · {formatBytes(c.memory)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {tab === 'ports' && (
                <div className="space-y-3">
                  <div className="relative max-w-sm">
                    <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                      placeholder="Filter ports, PIDs, or process names…"
                      className="w-full h-8 pl-8 pr-3 rounded-[8px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                    />
                  </div>

                  {filteredPorts.length === 0 ? (
                    <EmptyState
                      compact
                      icon={<Radio className="w-4 h-4" />}
                      title="No listening TCP ports found"
                      description="Dev servers and host services listening on ports will appear here."
                    />
                  ) : (
                    <div className="orca-card rounded-2xl divide-y divide-border overflow-hidden">
                      {filteredPorts.map((p, idx) => {
                        const procName =
                          typeof p.processName === 'string' && p.processName
                            ? p.processName
                            : typeof p.process === 'string' && p.process
                              ? p.process
                              : 'process';
                        const cmdText = typeof p.command === 'string' ? p.command : '';
                        const addrText = typeof p.address === 'string' ? p.address : '';
                        const pidNum = typeof p.pid === 'number' ? p.pid : undefined;
                        return (
                          <div
                            key={`${pidNum ?? idx}-${p.port}`}
                            className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-2">
                                <Badge variant="unread" className="font-mono">
                                  :{p.port}
                                </Badge>
                                <span className="font-semibold text-foreground truncate">
                                  {procName}
                                </span>
                                {pidNum !== undefined && (
                                  <Badge variant="outline" className="font-mono text-[10px]">
                                    PID {pidNum}
                                  </Badge>
                                )}
                              </div>
                              {(cmdText || addrText) && (
                                <div className="text-[11px] font-mono text-muted-foreground truncate">
                                  {addrText ? `${addrText}${cmdText ? ' · ' : ''}` : ''}
                                  {cmdText}
                                </div>
                              )}
                            </div>
                            {pidNum !== undefined && (
                              <Button
                                size="xs"
                                variant="danger"
                                icon={<Trash2 className="w-3 h-3" />}
                                onClick={() =>
                                  setKillTarget({
                                    kind: 'port',
                                    pid: pidNum,
                                    port: p.port,
                                    processName: procName,
                                  })
                                }
                              >
                                Kill
                              </Button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Kill Process Confirmation Modal */}
      <Modal
        open={Boolean(killTarget)}
        onClose={() => setKillTarget(null)}
        title={killTarget?.kind === 'terminal' ? 'Kill Remote Terminal PTY?' : 'Kill Listening Process?'}
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setKillTarget(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" loading={killBusy} onClick={() => void handleConfirmKill()}>
              Terminate Process
            </Button>
          </>
        }
      >
        <p className="text-xs text-muted-foreground leading-relaxed">
          {killTarget?.kind === 'terminal' ? (
            <>
              Terminates <strong className="text-foreground">{killTarget.label}</strong> (PID{' '}
              <code className="font-mono text-foreground">{killTarget.pid}</code>) on your remote
              Nexora host.
            </>
          ) : killTarget ? (
            <>
              Terminates <strong className="text-foreground">{killTarget.processName}</strong> (PID{' '}
              <code className="font-mono text-foreground">{killTarget.pid}</code>) listening on port{' '}
              <code className="font-mono text-foreground">:{killTarget.port}</code>.
            </>
          ) : null}
        </p>
      </Modal>
    </PageFrame>
  );
}
