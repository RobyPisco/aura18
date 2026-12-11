import type { BackingState, ShowState } from '@aura18/shared';

export type ShowLockDecision =
  | { kind: 'allow' }
  /** Nothing would change: answered without re-running the automations (no scene recall mid-song) */
  | { kind: 'noop' }
  | { kind: 'refuse'; playingSongId: string | null };

/**
 * Show lock. While a backing track plays, activating another song (or another setlist) would
 * recall its XR18 scene, send its Program Changes and tempo in the middle of the song: refused
 * unless the request says `confirm: true` (the device asked the musician first). The player's
 * own steps (medley, next song at the end, resume) do not come through here.
 */
export function showLockDecision(
  show: Pick<ShowState, 'activeSetlistId' | 'activeSongId'>,
  backing: Pick<BackingState, 'status' | 'songId'>,
  req: { activeSetlistId?: string | null; activeSongId?: string | null; confirm?: unknown },
): ShowLockDecision {
  if (backing.status !== 'playing' || req.confirm === true) return { kind: 'allow' };
  const playing = backing.songId ?? show.activeSongId;
  const songChange = req.activeSongId !== undefined && req.activeSongId !== playing;
  const setlistChange = req.activeSetlistId !== undefined && req.activeSetlistId !== show.activeSetlistId;
  if (songChange || setlistChange) return { kind: 'refuse', playingSongId: backing.songId };
  // The song already playing tapped again: nothing to do (re-recalling its scene would undo
  // what the sound engineer changed during the song)
  return { kind: 'noop' };
}
