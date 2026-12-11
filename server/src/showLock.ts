import type { BackingState, ShowState } from '@aura18/shared';

export type ShowLockDecision =
  | { kind: 'allow' }
  /** Nothing would change: answered without re-running the automations (no scene recall mid-song) */
  | { kind: 'noop' }
  | { kind: 'refuse'; playingSongId: string | null }
  /**
   * Confirmed choice of another song while the show is locked: queue it as the next song.
   * Nothing is recalled now. `songId` null = only a setlist was asked (its first song is cued).
   */
  | { kind: 'cue'; songId: string | null; setlistId: string | null };

/** The show is locked while a backing track plays and from the moment Play is pressed */
export function isShowLocked(backing: Pick<BackingState, 'status' | 'startingSongId'>): boolean {
  return backing.status === 'playing' || Boolean(backing.startingSongId);
}

/**
 * Show lock. While a backing track plays (or is starting: Play pressed, checks or decoding in
 * progress), activating another song (or another setlist) would recall its XR18 scene, send its
 * Program Changes and tempo in the middle of the song, for a song that is not the one heard:
 * refused (409) unless the request says `confirm: true` (the device asked the musician first);
 * a confirmed one is QUEUED as the next song, never applied now. The player's own steps
 * (medley, next song at the end, resume) do not come through here.
 */
export function showLockDecision(
  show: Pick<ShowState, 'activeSetlistId' | 'activeSongId'>,
  backing: Pick<BackingState, 'status' | 'songId' | 'startingSongId'>,
  req: { activeSetlistId?: string | null; activeSongId?: string | null; confirm?: unknown },
): ShowLockDecision {
  if (!isShowLocked(backing)) return { kind: 'allow' };
  const playing = backing.startingSongId ?? backing.songId ?? show.activeSongId;
  const songChange = req.activeSongId !== undefined && req.activeSongId !== playing;
  const setlistChange = req.activeSetlistId !== undefined && req.activeSetlistId !== show.activeSetlistId;
  if (songChange || setlistChange) {
    if (req.confirm !== true) return { kind: 'refuse', playingSongId: playing ?? null };
    return {
      kind: 'cue',
      songId: songChange ? (req.activeSongId ?? null) : null,
      setlistId: setlistChange ? (req.activeSetlistId ?? null) : null,
    };
  }
  // The song already playing tapped again: nothing to do (re-recalling its scene would undo
  // what the sound engineer changed during the song)
  return { kind: 'noop' };
}
