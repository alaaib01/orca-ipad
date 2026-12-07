import { forkApi } from '../rpc'
import { nativeBridge, type NativePushRegistration } from './bridge'

const PUSH_PREFS_STORAGE_KEY = 'orca.ipad.pushPrefs.v1'

export type ApnsEnvironmentPref = 'auto' | 'sandbox' | 'production'

export interface PushNotificationPrefs {
  enabled: boolean
  onlyWhenDesktopAway: boolean
  onlyWhenAgentNeedsInput: boolean
  sound: boolean
  apnsEnvironmentOverride?: ApnsEnvironmentPref
}

export interface PushSyncOutcome {
  ok: boolean
  channel?: 'fork.ipad.push' | 'notifications.registerPush'
  registration?: NativePushRegistration
  reason?: string
  message: string
}

const DEFAULT_PUSH_PREFS: PushNotificationPrefs = {
  enabled: true,
  onlyWhenDesktopAway: false,
  onlyWhenAgentNeedsInput: false,
  sound: true,
  apnsEnvironmentOverride: 'auto'
}

export function loadPushPrefs(): PushNotificationPrefs {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_PUSH_PREFS }
  try {
    const raw = localStorage.getItem(PUSH_PREFS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_PUSH_PREFS }
    const parsed = JSON.parse(raw) as Partial<PushNotificationPrefs>
    return { ...DEFAULT_PUSH_PREFS, ...parsed }
  } catch {
    return { ...DEFAULT_PUSH_PREFS }
  }
}

export function savePushPrefs(prefs: PushNotificationPrefs): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(PUSH_PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // ignore storage quota errors
  }
}

function describePushReason(reason?: string): string {
  switch (reason) {
    case 'unconfigured':
      return 'Remote Orca host does not have ORCA_FORK_IPAD_PUSH_GATEWAY_URL configured yet.'
    case 'not_runtime_device':
      return 'Host requires a runtime-scoped pairing for fork.ipad.push (falling back to mobile push).'
    case 'gateway_unreachable':
      return 'Remote Orca host could not reach its configured APNs push gateway.'
    case 'gateway_rejected':
      return 'APNs push gateway rejected the device token or bundle topic.'
    case 'storage_failed':
      return 'Remote Orca host failed to persist the push registration.'
    case 'not_registered':
      return 'Device is not registered on the remote host yet.'
    case 'unavailable':
      return 'Push gateway is currently unavailable on the remote host.'
    case 'rejected':
      return 'Push gateway rejected the test notification.'
    default:
      return reason || 'Push registration failed.'
  }
}

/**
 * Obtains the native iPadOS APNs token via `UNUserNotificationCenter` +
 * `registerForRemoteNotifications()` and registers it on the paired remote Orca host.
 */
export async function syncPushRegistrationWithHost(
  prefs: PushNotificationPrefs = loadPushPrefs()
): Promise<PushSyncOutcome> {
  if (!prefs.enabled) {
    return { ok: false, reason: 'disabled', message: 'Push notifications are turned off.' }
  }
  if (!nativeBridge.isNativeIPad) {
    return {
      ok: false,
      reason: 'not_native',
      message: 'APNs push registration is available in the native iPadOS app.'
    }
  }

  let reg: NativePushRegistration
  try {
    reg = await nativeBridge.registerPush()
  } catch (err) {
    return {
      ok: false,
      reason: 'apns_failed',
      message: err instanceof Error ? err.message : 'Failed to obtain APNs device token.'
    }
  }

  const effectiveApnsEnv: 'sandbox' | 'production' =
    prefs.apnsEnvironmentOverride === 'sandbox' || prefs.apnsEnvironmentOverride === 'production'
      ? prefs.apnsEnvironmentOverride
      : reg.apnsEnvironment

  const effectiveReg: NativePushRegistration = {
    ...reg,
    apnsEnvironment: effectiveApnsEnv
  }

  const filter = {
    onlyWhenDesktopAway: prefs.onlyWhenDesktopAway,
    onlyWhenAgentNeedsInput: prefs.onlyWhenAgentNeedsInput,
    sound: prefs.sound
  }

  // Primary path: fork.ipad.push.register (for runtime-scoped iPad pairings)
  try {
    const res = await forkApi.ipadParity.registerPush({
      token: effectiveReg.token,
      apnsEnvironment: effectiveReg.apnsEnvironment,
      filter
    })
    if (res?.registered) {
      return {
        ok: true,
        channel: 'fork.ipad.push',
        registration: effectiveReg,
        message: `Registered with remote host (${effectiveReg.apnsEnvironment}).`
      }
    }
    if (res?.reason !== 'not_runtime_device') {
      return {
        ok: false,
        channel: 'fork.ipad.push',
        registration: effectiveReg,
        reason: res?.reason,
        message: describePushReason(res?.reason)
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    // If the host doesn't expose fork.ipad.push or pairing is mobile-scoped, fall back below
    if (!msg.includes('method_not_found') && !msg.includes('forbidden') && !msg.includes('not_allowed')) {
      return {
        ok: false,
        registration: effectiveReg,
        reason: 'rpc_error',
        message: msg
      }
    }
  }

  // Fallback path: upstream notifications.registerPush (for mobile-scoped pairings)
  try {
    await forkApi.ipadParity.registerMobilePush({
      token: effectiveReg.token,
      apnsEnvironment: effectiveReg.apnsEnvironment,
      filter
    })
    return {
      ok: true,
      channel: 'notifications.registerPush',
      registration: effectiveReg,
      message: `Registered via mobile push channel (${effectiveReg.apnsEnvironment}).`
    }
  } catch (err) {
    return {
      ok: false,
      registration: effectiveReg,
      reason: 'rpc_error',
      message: err instanceof Error ? err.message : 'Failed to register APNs token on host.'
    }
  }
}

export async function unregisterPushFromHost(): Promise<void> {
  await Promise.allSettled([
    forkApi.ipadParity.unregisterPush(),
    forkApi.ipadParity.unregisterMobilePush()
  ])
}

export async function sendTestPushNotification(): Promise<{
  ok: boolean
  message: string
}> {
  try {
    const res = await forkApi.ipadParity.testPush()
    if (res?.accepted) {
      return {
        ok: true,
        message: 'Test push accepted by remote host — it should arrive on your iPad shortly.'
      }
    }
    return {
      ok: false,
      message: describePushReason(res?.reason)
    }
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Test push failed.'
    }
  }
}
