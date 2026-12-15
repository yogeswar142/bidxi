// Singleton Audio Manager for BidXI IPL Mock Auction
// Handles background music looping, autoplay policy fallback, and smooth fade in/out transitions.

export interface AudioState {
  volume: number; // 0.0 to 1.0
  isMuted: boolean;
  isPlaying: boolean;
  isBlocked: boolean;
}

type AudioSubscriber = (state: AudioState) => void;

class AudioManager {
  private audio: HTMLAudioElement | null = null;
  private clickAudio: HTMLAudioElement | null = null;
  private volume: number = 0.4; // Default pleasant background volume
  private isMuted: boolean = false;
  private isPlaying: boolean = false;
  private isBlocked: boolean = false;
  private targetPlayingState: boolean = false;
  private fadeAnimationId: number | null = null;
  private subscribers: Set<AudioSubscriber> = new Set();
  private userInteractionBound: boolean = false;

  constructor() {
    if (typeof window === 'undefined') return;

    // Load saved volume and mute preference
    try {
      const savedVol = localStorage.getItem('bidxi_music_volume');
      if (savedVol !== null) {
        const parsed = parseFloat(savedVol);
        if (!isNaN(parsed) && parsed >= 0 && parsed <= 1) {
          this.volume = parsed;
        }
      }

      const savedMute = localStorage.getItem('bidxi_music_muted');
      if (savedMute !== null) {
        this.isMuted = savedMute === 'true';
      }
    } catch (e) {
      console.warn('[Audio] Failed to read settings from localStorage:', e);
    }

    this.initAudioElement();
    this.setupGlobalClickListener();
  }

  private initAudioElement() {
    if (typeof window === 'undefined') return;

    try {
      this.audio = new Audio('/audio/main-music.mp3');
      this.audio.loop = true;
      this.audio.preload = 'auto';
      this.audio.volume = this.isMuted ? 0 : this.volume;

      this.clickAudio = new Audio('/audio/click-sound.mp3');
      this.clickAudio.preload = 'auto';

      this.audio.addEventListener('play', () => {
        this.isPlaying = true;
        this.isBlocked = false;
        this.notifySubscribers();
      });

      this.audio.addEventListener('pause', () => {
        this.isPlaying = false;
        this.notifySubscribers();
      });

      this.audio.addEventListener('error', (e) => {
        console.warn('[Audio] Error loading audio track:', e);
      });
    } catch (err) {
      console.error('[Audio] Audio initialization error:', err);
    }
  }

  /**
   * Snappy click sound on interactive button presses.
   */
  public playClickSound() {
    if (this.isMuted || typeof window === 'undefined') return;
    try {
      if (this.clickAudio) {
        this.clickAudio.currentTime = 0;
        this.clickAudio.volume = Math.min(1, Math.max(0.15, this.volume * 1.5));
        this.clickAudio.play().catch(() => {});
      }
    } catch (e) {}
  }

  /**
   * Sets up global capture listener for all button and interactive clicks.
   */
  private setupGlobalClickListener() {
    if (typeof window === 'undefined') return;
    window.addEventListener(
      'click',
      (e) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;
        const btn = target.closest('button, [role="button"], input[type="submit"], input[type="range"], select');
        if (btn) {
          this.playClickSound();
        }
      },
      { capture: true, passive: true }
    );
  }

  private notifySubscribers() {
    const state = this.getState();
    this.subscribers.forEach((sub) => sub(state));
  }

  private handleUserInteraction = () => {
    if (this.targetPlayingState && (!this.audio || this.audio.paused)) {
      this.fadeIn();
    }
    this.cleanupUserInteraction();
  };

  private setupUserInteractionFallback() {
    if (this.userInteractionBound || typeof window === 'undefined') return;
    this.userInteractionBound = true;
    const events = ['pointerdown', 'keydown', 'click', 'touchstart'];
    events.forEach((evt) => {
      window.addEventListener(evt, this.handleUserInteraction, { once: true, passive: true });
    });
  }

  private cleanupUserInteraction() {
    if (!this.userInteractionBound || typeof window === 'undefined') return;
    this.userInteractionBound = false;
    const events = ['pointerdown', 'keydown', 'click', 'touchstart'];
    events.forEach((evt) => {
      window.removeEventListener(evt, this.handleUserInteraction);
    });
  }

  private cancelFadeAnimation() {
    if (this.fadeAnimationId !== null) {
      cancelAnimationFrame(this.fadeAnimationId);
      this.fadeAnimationId = null;
    }
  }

  /**
   * Smoothly fades in the background music to target volume.
   */
  public fadeIn(durationMs = 1500): Promise<void> {
    this.targetPlayingState = true;
    if (!this.audio) return Promise.resolve();

    this.cancelFadeAnimation();

    const targetVol = this.isMuted ? 0 : this.volume;

    // If already at target volume and playing, nothing to do
    if (!this.audio.paused && Math.abs(this.audio.volume - targetVol) < 0.01) {
      return Promise.resolve();
    }

    // Try playing if paused
    if (this.audio.paused) {
      const playPromise = this.audio.play();
      if (playPromise !== undefined) {
        playPromise
          .then(() => {
            this.isBlocked = false;
            this.notifySubscribers();
          })
          .catch((err) => {
            // Autoplay policy blocked audio without user gesture
            console.log('[Audio] Autoplay blocked, waiting for user gesture:', err.name);
            this.isBlocked = true;
            this.notifySubscribers();
            this.setupUserInteractionFallback();
          });
      }
    }

    if (durationMs <= 0 || targetVol === 0) {
      this.audio.volume = targetVol;
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      const startVol = this.audio ? this.audio.volume : 0;
      const startTime = performance.now();

      const step = (currentTime: number) => {
        if (!this.audio || !this.targetPlayingState) {
          resolve();
          return;
        }

        const elapsed = currentTime - startTime;
        const progress = Math.min(elapsed / durationMs, 1);
        
        // Linear fade interpolation clamped to [0, targetVol]
        const currentVol = startVol + (targetVol - startVol) * progress;
        this.audio.volume = Math.max(0, Math.min(1, currentVol));

        if (progress < 1) {
          this.fadeAnimationId = requestAnimationFrame(step);
        } else {
          this.audio.volume = targetVol;
          this.fadeAnimationId = null;
          resolve();
        }
      };

      this.fadeAnimationId = requestAnimationFrame(step);
    });
  }

  /**
   * Smoothly fades out the background music and pauses it.
   */
  public fadeOut(durationMs = 1500): Promise<void> {
    this.targetPlayingState = false;
    if (!this.audio || this.audio.paused) return Promise.resolve();

    this.cancelFadeAnimation();

    if (durationMs <= 0) {
      this.audio.volume = 0;
      this.audio.pause();
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      const startVol = this.audio ? this.audio.volume : 0;
      const startTime = performance.now();

      const step = (currentTime: number) => {
        if (!this.audio || this.targetPlayingState) {
          resolve();
          return;
        }

        const elapsed = currentTime - startTime;
        const progress = Math.min(elapsed / durationMs, 1);

        // Linear fade down to 0
        const currentVol = startVol * (1 - progress);
        this.audio.volume = Math.max(0, Math.min(1, currentVol));

        if (progress < 1) {
          this.fadeAnimationId = requestAnimationFrame(step);
        } else {
          this.audio.volume = 0;
          this.audio.pause();
          this.fadeAnimationId = null;
          resolve();
        }
      };

      this.fadeAnimationId = requestAnimationFrame(step);
    });
  }

  /**
   * Sets music volume (0.0 to 1.0) and persists in localStorage.
   */
  public setVolume(newVolume: number) {
    const clamped = Math.max(0, Math.min(1, newVolume));
    this.volume = clamped;

    try {
      localStorage.setItem('bidxi_music_volume', String(clamped));
    } catch (e) {
      console.warn('[Audio] Failed to persist volume setting:', e);
    }

    if (this.audio) {
      if (this.targetPlayingState && !this.isMuted) {
        // If not fading, set volume directly
        if (!this.fadeAnimationId) {
          this.audio.volume = clamped;
        }
      }
    }

    this.notifySubscribers();
  }

  /**
   * Sets mute state and persists in localStorage.
   */
  public setMuted(muted: boolean) {
    this.isMuted = muted;

    try {
      localStorage.setItem('bidxi_music_muted', String(muted));
    } catch (e) {
      console.warn('[Audio] Failed to persist mute setting:', e);
    }

    if (this.audio) {
      if (muted) {
        this.audio.volume = 0;
      } else if (this.targetPlayingState) {
        this.audio.volume = this.volume;
        if (this.audio.paused) {
          this.audio.play().catch(() => {});
        }
      }
    }

    this.notifySubscribers();
  }

  public toggleMute() {
    this.setMuted(!this.isMuted);
  }

  public getState(): AudioState {
    return {
      volume: this.volume,
      isMuted: this.isMuted,
      isPlaying: this.isPlaying,
      isBlocked: this.isBlocked,
    };
  }

  public subscribe(callback: AudioSubscriber): () => void {
    this.subscribers.add(callback);
    callback(this.getState());
    return () => {
      this.subscribers.delete(callback);
    };
  }
}

export const audioManager = new AudioManager();
