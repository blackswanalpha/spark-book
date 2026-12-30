/* ============================================================
   sparkBook · src/studio/sound.ts
   The sound that was put on the stage last. It plays on while other files
   are looked at, so its player stays, out of sight, until it is put away or
   another sound takes its place.
   ============================================================ */
import { create } from "zustand";
import { useDocs } from "@store/documents";

interface Sound {
  /** The open file that is the sound, or null. */
  id: string | null;
  /** Its element, once it has played. */
  el: HTMLAudioElement | null;
  playing: boolean;
  /** Another one was playing when this one was opened, so it goes on with this. */
  goOn: boolean;
  /** It is what is on the stage. */
  front: boolean;
}
const NONE: Sound = { id: null, el: null, playing: false, goOn: false, front: false };
export const useSound = create<Sound>(() => NONE);

export function putAway(): void {
  useSound.getState().el?.pause();
  useSound.setState(NONE);
}

/** What is in front now. A sound that was silent when its file was left goes
    with it. Paused later, it waits. */
export function inFront(id: string | null): void {
  const { docs } = useDocs.getState();
  const was = useSound.getState();
  if (id && docs[id]?.mode === "audio") {
    useSound.setState(id === was.id ? { front: true } : { ...NONE, id, goOn: was.playing, front: true });
  } else if (was.id && ((was.front && !was.playing) || !docs[was.id])) putAway();
  else if (was.front) useSound.setState({ front: false });
}

/** Its player is gone, as while its versions are compared. */
export function silent(id: string): void {
  if (useSound.getState().id === id) useSound.setState({ el: null, playing: false });
}

/** Its player can go by itself, as when the file gets another name. The next one
    goes on where this one was playing. */
function onGone(this: HTMLAudioElement): void {
  if (useSound.getState().el === this) useSound.setState(this.isConnected ? { playing: false } : { el: null, playing: false, goOn: true });
}

/** Follows the players in `pane`. Events of players do not bubble, but they
    can be caught on their way down. */
export function hear(pane: HTMLElement): () => void {
  const sound = (el: EventTarget | null) => (el instanceof HTMLAudioElement && el.closest("[data-sound]") ? el : null);
  const loud = (el: EventTarget | null) => el instanceof HTMLMediaElement && !el.paused && !el.muted && el.volume > 0;
  const on = (e: Event) => {
    const el = sound(e.target);
    if (el) {
      // Taken out of the page it stops, and nothing on the page hears that.
      el.addEventListener("pause", onGone);
      if (e.type === "loadedmetadata") {
        const was = useSound.getState();
        const goOn = was.goOn || (was.playing && was.el !== null && was.el !== el);
        useSound.setState({ el, goOn: false, playing: !el.paused });
        if (goOn) void el.play().catch(() => {});
      } else useSound.setState({ el, playing: !el.paused && !el.error });
      // One at a time, whichever was asked for last.
      if (e.type === "play") for (const other of pane.querySelectorAll<HTMLMediaElement>("audio, video")) if (!sound(other) && loud(other)) other.pause();
      // A film without its sound is looked at to the music.
    } else if (loud(e.target)) useSound.getState().el?.pause();
  };
  const told = ["play", "pause", "ended", "error", "loadedmetadata", "volumechange"];
  told.forEach((t) => pane.addEventListener(t, on, true));
  return () => told.forEach((t) => pane.removeEventListener(t, on, true));
}
