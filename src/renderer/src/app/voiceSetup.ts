import { detectVoiceSupport } from "../voice/voiceInput";
import { recognizerPlace } from "../voice/whisperClient";
import type { ShellGet } from "./store";
import { useShellStore } from "./store";

/**
 * The first voice reads a page takes (docs/composer.md, "Voice"): the saved
 * dictation choice, then every change of it; whether this computer's
 * graphics can run speech at all, which hides the affordance where it
 * cannot; and whether the voice model's files are here yet. The main
 * window (store.ts) and the card overlay's page (overlayStart.ts) both
 * start it, since the key works in either.
 */
export function followVoiceSetup(get: ShellGet): void {
  const set = useShellStore.setState;
  window.infinitary.settings.onDictation(get().applyDictation);
  void window.infinitary.settings
    .getDictation()
    .then(get().applyDictation)
    .catch(() => {});
  // The graphics gate: no card or adapter where the model runs means the
  // voice affordance hides entirely.
  void recognizerPlace()
    .then(detectVoiceSupport)
    .then((supported) => set({ voiceSupported: supported }));
  void window.infinitary.voice
    .status()
    .then((status) => set({ voiceModelReady: status.modelReady }))
    .catch(() => {});
  window.infinitary.voice.onProgress((progress) => {
    const notice = useShellStore.getState().voiceNotice;
    if (notice?.kind === "download") {
      set({ voiceNotice: { kind: "download", fraction: progress.fraction } });
    }
  });
}
