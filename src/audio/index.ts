// Audio module: `createAudio()` is safe to call and use before any user gesture. The AudioContext is only
// created in resume(); nothing plays and update/event/ui do nothing until the context is running.
import type { Audio, GameEvent, PlayerState } from '../core/contract';
import { AudioEngine } from './engine';
export { AudioEngine } from './engine';

export function createAudio(): Audio {
  let ctx: AudioContext | null = null, eng: AudioEngine | null = null;
  let enabled = true, running = false, dead = false, timer: ReturnType<typeof setTimeout> | 0 = 0;
  const sync = () => { running = !!ctx && ctx.state === 'running'; };
  return {
    resume() {
      if (dead) return;
      try {
        if (!ctx) {
          const C = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext });
          const K = C.AudioContext || C.webkitAudioContext;
          if (!K) { dead = true; return; }
          ctx = new K({ latencyHint: 'interactive' });
          ctx.onstatechange = sync;
          eng = new AudioEngine(ctx);
          eng.setEnabled(enabled);
        }
        if (enabled) ctx.resume().then(sync, () => { /* still blocked: next gesture retries */ });
      } catch { dead = true; ctx = null; eng = null; running = false; }
    },
    setEnabled(on: boolean) {
      enabled = on;
      if (timer) { clearTimeout(timer); timer = 0; }
      if (!ctx || !eng) return;
      try {
        eng.setEnabled(on);
        if (on) ctx.resume().then(sync, () => {});
        else timer = setTimeout(() => { if (!enabled && ctx) ctx.suspend().then(sync, () => {}); }, 350);
      } catch { /* ignore */ }
    },
    update(dt: number, p: PlayerState, extra: { throttle: number; rebuild: number; paused: boolean }) {
      if (running && enabled && eng) eng.update(dt, p, extra);
    },
    event(e: GameEvent) { if (running && enabled && eng) eng.event(e); },
    ui(kind) { if (running && enabled && eng) eng.ui(kind); },
    hit(k: number, wreck: boolean) { if (running && enabled && eng) eng.crash(k, wreck); },
    siren(g: number) { if (running && enabled && eng) eng.siren(g); },
    /** for tests: is a context there, and is it running */
    get state() { return { state: ctx ? ctx.state : 'none', time: ctx ? ctx.currentTime : 0, running, enabled }; },
  } as Audio;
}
