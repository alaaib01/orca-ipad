import { settingsApi } from '@/rpc';

const SEEDED_KEY = 'orca.claudeChromeDefault.v1';

/**
 * Claude Code's Chrome integration is on by default: add `--chrome` to the host's Claude CLI arguments once.
 * An explicit `--chrome` / `--no-chrome` is respected, and the seed never repeats, so removing the flag sticks.
 */
export async function ensureClaudeChromeDefault(): Promise<void> {
  try {
    if (localStorage.getItem(SEEDED_KEY)) return;
    const launch = await settingsApi.getAgentLaunch();
    const maps = [launch.agentUserArgs, launch.agentDefaultArgs] as Array<Record<string, string> | undefined>;
    const current = (maps.find((m) => m && typeof m === 'object')?.claude ?? '').trim();
    if (!/(^|\s)--(no-)?chrome(\s|$)/.test(current)) {
      await settingsApi.mutateAgentLaunch({
        type: 'user-arguments',
        agent: 'claude',
        value: current ? `${current} --chrome` : '--chrome',
      });
    }
    localStorage.setItem(SEEDED_KEY, '1');
  } catch {
    /* host unreachable or storage unavailable: retry on the next connect */
  }
}
