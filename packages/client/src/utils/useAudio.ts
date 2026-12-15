import { useState, useEffect } from 'react';
import { audioManager, AudioState } from './audioManager';

export function useAudio() {
  const [audioState, setAudioState] = useState<AudioState>(() => audioManager.getState());

  useEffect(() => {
    return audioManager.subscribe((state) => {
      setAudioState(state);
    });
  }, []);

  return {
    ...audioState,
    setVolume: (v: number) => audioManager.setVolume(v),
    setMuted: (m: boolean) => audioManager.setMuted(m),
    toggleMute: () => audioManager.toggleMute(),
    fadeIn: (d?: number) => audioManager.fadeIn(d),
    fadeOut: (d?: number) => audioManager.fadeOut(d),
    playClickSound: () => audioManager.playClickSound(),
  };
}
