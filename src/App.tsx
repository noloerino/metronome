import { sfxr } from "jsfxr";
import { useState, useCallback, useRef } from 'react'
import './App.css'

// TODO: have option for percussive note instead of sine wave
// TODO: time signature + compound time signature configuration
// TODO: color themes
// TODO: volume slider
const HIT_STRONG_FREQ = 1325; // E5
const HIT_WEAK_FREQ = 882; // A4
const HIT_PARAMS_BASE = {
  "oldParams": true,
  "wave_type": 2,
  "p_env_attack": 0,
  "p_env_sustain": 0.123,
  "p_env_punch": 0.3634215449626834,
  "p_env_decay": 0.368,
  "p_base_freq": 0.544,
  "p_freq_limit": 0,
  "p_freq_ramp": 0.01,
  "p_freq_dramp": 0,
  "p_vib_strength": 0,
  "p_vib_speed": 0,
  "p_arp_mod": 0.108,
  "p_arp_speed": 1,
  "p_duty": 0,
  "p_duty_ramp": 0,
  "p_repeat_speed": 0,
  "p_pha_offset": 0,
  "p_pha_ramp": 0,
  "p_lpf_freq": 0.24,
  "p_lpf_ramp": -0.029,
  "p_lpf_resonance": 0,
  "p_hpf_freq": 0,
  "p_hpf_ramp": 0,
  "sound_vol": 0.055,
  "sample_rate": 44100,
  "sample_size": 16
};

enum BeatState {
  SampleWait,
  Playing,
  Paused,
}

function App() {
  // timestamps when the user clicked a button; used to guess a tempo
  const [hitSamples, setHitSamples] = useState([]);
  const MIN_BPM = 30;
  const MAX_BPM = 360;
  const DEFAULT_BPM = 120;
  const [beatDelayMs, setBeatDelayMs] = useState(60 * 1000 / DEFAULT_BPM);
  const [beatState, setBeatState] = useState<BeatState>(BeatState.Paused);
  const timerHandle = useRef<number | null>(null);
  // 60 bpm = 1 second; it's pretty safe to assume people aren't going slower than 30 bpm
  // (enforced by the MIN_BPM constant)
  const BEAT_TIMEOUT_MS = 2000;

  const a = sfxr.toAudio(HIT_PARAMS_BASE);
  const playNote = useCallback(() => {
    a.play();
  }, []);

  const onTimingHit = useCallback((now: number) => {
    // Cancel any existing setInterval operations, and play a beat immediately
    if (timerHandle.current !== null) {
      clearInterval(timerHandle.current)
      timerHandle.current = null;
    }
    playNote();
    // TODO use a sliding window (maybe last 8 samples?) to let people correct mistakes
    const lastHitSample = hitSamples.length > 0 ? hitSamples[hitSamples.length - 1] : undefined;
    if (lastHitSample === undefined) {
      setHitSamples([now]);
      setBeatState(BeatState.SampleWait);
    } else {
      // If BEAT_TIMEOUT_MS has elapsed, then clear old samples.
      const timedOut = (now - lastHitSample) > BEAT_TIMEOUT_MS;
      const newSamples = timedOut ? [now] : [...hitSamples, now];
      setHitSamples(newSamples)
      // Compute gaps between samples, and update the average bpm guess
      const gaps = [];
      for (let i = 1; i < newSamples.length; i++) {
        gaps.push(newSamples[i] - newSamples[i - 1]);
      }
      const meanGapMs = gaps.reduce((acc, x) => acc + x, 0) / gaps.length;
      const delay = timedOut ? (60 * 1000 / DEFAULT_BPM) : meanGapMs
      // convert ms per beat to beats per minute
      setBeatDelayMs(delay);
      if (newSamples.length >= 4) {
        setBeatState(BeatState.Playing);
        timerHandle.current = setInterval(playNote, delay);
      }
    }
  }, [hitSamples]);

  // The pause button cancels the existing timeout. When the metronome resumes, the first beat is
  // relative to when the button was pressed.
  const togglePause = useCallback(() => {
    if (beatState === BeatState.Paused) {
      playNote();
      setBeatState(BeatState.Playing);
      timerHandle.current = setInterval(playNote, beatDelayMs);
    } else {
      clearInterval(timerHandle.current);
      timerHandle.current = null;
      setBeatState(BeatState.Paused);
    }
  }, [beatState]);

  return (
    <div>
      <div>
        <button type="button" onClick={togglePause}>
          play/pause
        </button>
      </div>
      <section id="center">
        <button
          type="button"
          onClick={() => onTimingHit(performance.now())}
        >
          Press to sync
        </button>
        <div>samples: {hitSamples.map((n) => n.toFixed(2)).join(", ")}</div>
        <div>bpm: {60 * 1000 / beatDelayMs}</div>
        <div>state: {beatState}</div>
      </section>
    </div>
  )
}

export default App
