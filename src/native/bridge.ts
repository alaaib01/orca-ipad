/**
 * Native Apple WKWebView bridge (`window.webkit.messageHandlers.orcaBridge`)
 * supporting both native iPadOS (`OrcaIPad`) and native macOS (`OrcaMac`),
 * with graceful browser `localStorage` / Web API fallback.
 */

export type NativePlatform = 'ipados' | 'macos' | 'web'

export type HapticStyle = 'light' | 'medium' | 'heavy' | 'selection' | 'success' | 'warning' | 'error'
export type AppLifecycleEvent = 'foreground' | 'background' | 'active' | 'inactive'

export interface HardwareShortcutEvent {
  key: string
  meta?: boolean
  shift?: boolean
  alt?: boolean
  ctrl?: boolean
  command?: string
}

export interface NativePushRegistration {
  token: string
  apnsEnvironment: 'sandbox' | 'production'
  bundleId: string
}

export interface NativePushStatus {
  authorizationStatus: 'authorized' | 'provisional' | 'ephemeral' | 'denied' | 'notDetermined' | 'unknown' | 'unsupported'
  apnsEnvironment?: 'sandbox' | 'production'
  bundleId?: string
  hasToken: boolean
  tokenPreview?: string
  lastError?: string
}

export interface PushTappedPayload {
  worktreeId?: string
  paneKey?: string
  notificationId?: string
  source?: string
  title?: string
  body?: string
  [key: string]: unknown
}

interface WebKitMessageHandler {
  postMessage: (message: unknown) => void
}

interface OrcaNativeWindow extends Window {
  webkit?: {
    messageHandlers?: {
      orcaBridge?: WebKitMessageHandler
    }
  }
  __orcaPlatform?: 'macos' | 'ipados'
  __orcaNativeResolve?: (requestId: string, result: unknown, error?: string) => void
  __orcaNativeEvent?: (eventName: string, payload: unknown) => void
}

const STORAGE_KEY_PAIRING = 'orca.ipad.pairing.v1'

const pendingNativeCalls = new Map<
  string,
  { resolve: (value: unknown) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
>()
const lifecycleListeners = new Set<(event: AppLifecycleEvent) => void>()
const shortcutListeners = new Set<(event: HardwareShortcutEvent) => void>()
const pushTapListeners = new Set<(payload: PushTappedPayload) => void>()

let nativeCallCounter = 0
let browserListenersInstalled = false

function getNativeWindow(): OrcaNativeWindow | null {
  return typeof window !== 'undefined' ? (window as OrcaNativeWindow) : null
}

function getMessageHandler(): WebKitMessageHandler | null {
  return getNativeWindow()?.webkit?.messageHandlers?.orcaBridge ?? null
}

function installGlobalCallbacks(): void {
  const win = getNativeWindow()
  if (!win) return

  if (!win.__orcaNativeResolve) {
    win.__orcaNativeResolve = (requestId: string, result: unknown, error?: string) => {
      const pending = pendingNativeCalls.get(requestId)
      if (!pending) return
      pendingNativeCalls.delete(requestId)
      clearTimeout(pending.timer)
      if (error) {
        pending.reject(new Error(error))
      } else {
        pending.resolve(result)
      }
    }
  }

  if (!win.__orcaNativeEvent) {
    win.__orcaNativeEvent = (eventName: string, payload: unknown) => {
      if (eventName === 'lifecycle' && typeof payload === 'string') {
        for (const cb of lifecycleListeners) {
          cb(payload as AppLifecycleEvent)
        }
      } else if (eventName === 'hardwareShortcut' && payload && typeof payload === 'object') {
        for (const cb of shortcutListeners) {
          cb(payload as HardwareShortcutEvent)
        }
      } else if (eventName === 'pushTapped' && payload && typeof payload === 'object') {
        for (const cb of pushTapListeners) {
          cb(payload as PushTappedPayload)
        }
      }
    }
  }

  if (!browserListenersInstalled && typeof document !== 'undefined') {
    browserListenersInstalled = true
    document.addEventListener('visibilitychange', () => {
      const state: AppLifecycleEvent = document.visibilityState === 'visible' ? 'foreground' : 'background'
      for (const cb of lifecycleListeners) {
        cb(state)
      }
    })
  }
}

installGlobalCallbacks()

function invokeNative<T = unknown>(action: string, payload?: Record<string, unknown>): Promise<T> {
  const handler = getMessageHandler()
  if (!handler) {
    return Promise.reject(new Error('Native iPad bridge unavailable'))
  }
  installGlobalCallbacks()
  const requestId = `native-${++nativeCallCounter}-${Date.now()}`
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingNativeCalls.delete(requestId)
      reject(new Error(`Native bridge call timed out: ${action}`))
    }, 5_000)

    pendingNativeCalls.set(requestId, {
      resolve: (val) => resolve(val as T),
      reject,
      timer
    })
    handler.postMessage({ requestId, action, ...(payload ? { payload } : {}) })
  })
}

export const nativeBridge = {
  get platform(): NativePlatform {
    const win = getNativeWindow()
    if (win?.__orcaPlatform === 'macos') return 'macos'
    if (win?.__orcaPlatform === 'ipados') return 'ipados'
    if (getMessageHandler() !== null) return 'ipados'
    return 'web'
  },

  get isNativeMac(): boolean {
    return this.platform === 'macos'
  },

  get isNativeApp(): boolean {
    return getMessageHandler() !== null
  },

  /** True when running inside either native WKWebView host (iPadOS or macOS). */
  get isNativeIPad(): boolean {
    return getMessageHandler() !== null
  },

  async getPairingRecord(): Promise<string | null> {
    if (this.isNativeIPad) {
      try {
        const res = await invokeNative<string | null>('keychain.get', { key: STORAGE_KEY_PAIRING })
        return typeof res === 'string' && res.length > 0 ? res : null
      } catch {
        // fallback to localStorage if Keychain bridge errors
      }
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(STORAGE_KEY_PAIRING)
    }
    return null
  },

  async savePairingRecord(json: string): Promise<void> {
    if (this.isNativeIPad) {
      try {
        await invokeNative<void>('keychain.set', { key: STORAGE_KEY_PAIRING, value: json })
        return
      } catch {
        // fallback below
      }
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_PAIRING, json)
    }
  },

  async clearPairingRecord(): Promise<void> {
    if (this.isNativeIPad) {
      try {
        await invokeNative<void>('keychain.delete', { key: STORAGE_KEY_PAIRING })
      } catch {
        // ignore
      }
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY_PAIRING)
    }
  },

  haptic(style: HapticStyle = 'light'): void {
    const handler = getMessageHandler()
    if (handler) {
      handler.postMessage({ action: 'haptic', payload: { style } })
    }
  },

  async copyText(text: string): Promise<boolean> {
    if (!text) return false
    if (this.isNativeIPad) {
      try {
        await invokeNative<boolean>('copyToClipboard', { text })
        return true
      } catch {
        // fall through to web clipboard
      }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text)
        return true
      } catch {
        // fall through to execCommand fallback
      }
    }
    if (typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.setAttribute('readonly', '')
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        ta.style.pointerEvents = 'none'
        document.body.appendChild(ta)
        ta.select()
        const ok = document.execCommand('copy')
        document.body.removeChild(ta)
        return ok
      } catch {
        return false
      }
    }
    return false
  },

  async readText(): Promise<string> {
    if (this.isNativeIPad) {
      try {
        const res = await invokeNative<string>('readFromClipboard')
        return typeof res === 'string' ? res : ''
      } catch {
        // fall through to web clipboard
      }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      try {
        return await navigator.clipboard.readText()
      } catch {
        return ''
      }
    }
    return ''
  },

  async shareText(text: string, title?: string): Promise<void> {
    if (this.isNativeIPad) {
      await invokeNative<void>('share', { text, ...(title ? { title } : {}) })
      return
    }
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      await navigator.share({ text, title })
      return
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    }
  },

  onLifecycle(cb: (event: AppLifecycleEvent) => void): () => void {
    installGlobalCallbacks()
    lifecycleListeners.add(cb)
    return () => {
      lifecycleListeners.delete(cb)
    }
  },

  onHardwareShortcut(cb: (event: HardwareShortcutEvent) => void): () => void {
    installGlobalCallbacks()
    shortcutListeners.add(cb)
    return () => {
      shortcutListeners.delete(cb)
    }
  },

  async registerPush(): Promise<NativePushRegistration> {
    if (!this.isNativeApp) {
      throw new Error('APNs push registration requires the native Orca app.')
    }
    const res = await invokeNative<NativePushRegistration>('push.register')
    if (!res || typeof res.token !== 'string' || res.token.length < 64) {
      throw new Error('APNs did not return a valid device token.')
    }
    return {
      token: res.token.toLowerCase(),
      apnsEnvironment: res.apnsEnvironment === 'production' ? 'production' : 'sandbox',
      bundleId:
        typeof res.bundleId === 'string'
          ? res.bundleId
          : this.isNativeMac
            ? 'com.orca.mac.workstation'
            : 'com.orca.ipad.workstation'
    }
  },

  async getPushStatus(): Promise<NativePushStatus> {
    if (!this.isNativeApp) {
      return {
        authorizationStatus: 'unsupported',
        hasToken: false,
        lastError: 'Open in the native iPadOS or macOS app to enable APNs push notifications.'
      }
    }
    try {
      return await invokeNative<NativePushStatus>('push.status')
    } catch (err) {
      return {
        authorizationStatus: 'unknown',
        hasToken: false,
        lastError: err instanceof Error ? err.message : 'Unable to query APNs status'
      }
    }
  },

  clearPushBadge(): void {
    const handler = getMessageHandler()
    if (handler) {
      handler.postMessage({ action: 'push.clearBadge' })
    }
  },

  onPushTapped(cb: (payload: PushTappedPayload) => void): () => void {
    installGlobalCallbacks()
    pushTapListeners.add(cb)
    return () => {
      pushTapListeners.delete(cb)
    }
  }
}
