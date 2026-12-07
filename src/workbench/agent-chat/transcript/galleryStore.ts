/**
 * The open image viewer. One at a time: every chat pane mounts a viewer but only the pane named by
 * `owner` shows it. In memory only; opening is the transcript's job, rendering the viewer's.
 */
import { create } from 'zustand'
import type { ChatImageRef } from './chatImage'

export interface GalleryState {
  owner: string
  images: ChatImageRef[]
  index: number
  /** The host selector images outside the attachment store are read through. */
  worktreeSelector?: string
}

interface GalleryStore {
  open: GalleryState | null
}

const useGalleryStore = create<GalleryStore>(() => ({ open: null }))

export function openGallery(state: GalleryState): void {
  if (state.images.length === 0) return
  useGalleryStore.setState({
    open: { ...state, index: Math.min(state.images.length - 1, Math.max(0, state.index)) }
  })
}

export function closeGallery(): void {
  if (useGalleryStore.getState().open !== null) useGalleryStore.setState({ open: null })
}

/** Closes the viewer only if `owner`'s pane has it open (a pane that goes away must not close another's). */
export function closeGalleryOf(owner: string): void {
  if (useGalleryStore.getState().open?.owner === owner) useGalleryStore.setState({ open: null })
}

export function setGalleryIndex(index: number): void {
  const open = useGalleryStore.getState().open
  if (!open) return
  const clamped = Math.min(open.images.length - 1, Math.max(0, index))
  if (clamped !== open.index) useGalleryStore.setState({ open: { ...open, index: clamped } })
}

/** The viewer's state for an owner without subscribing (for tests and one-off reads). */
export function getGallery(owner: string): GalleryState | null {
  const open = useGalleryStore.getState().open
  return open?.owner === owner ? open : null
}

export function useGallery(owner: string): GalleryState | null {
  return useGalleryStore((s) => (s.open?.owner === owner ? s.open : null))
}
