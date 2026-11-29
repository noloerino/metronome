import { sfxr } from "jsfxr";
import { useState, useCallback, useRef } from "react";
import {
  HIT_CLICK_STRONG,
  HIT_CLICK_WEAK,
  HIT_PARAMS_BASE,
} from "./SoundConfigs";
import "./App.css";

// TODO: time signature + compound time signature configuration
// TODO: color themes
// TODO: volume slider
// TODO: manual input for bpm
// const HIT_STRONG_FREQ = 1325; // E5
// const HIT_WEAK_FREQ = 882; // A4

enum BeatState {
  SampleWait,
  Playing,
  Paused,
}

enum BeatMode {
  Tone,
  Noise,
  // TODO use a normal click sound
}

const METER_STORAGE_KEY = "savedMeter";
const BPM_STORAGE_KEY = "savedBpm";

function App() {
  // timestamps when the user clicked a button; used to guess a tempo
  const [hitSamples, setHitSamples] = useState<number[]>([]);
  // TODO enforce min/max BPM
  // const MIN_BPM = 30;
  // const MAX_BPM = 360;
  const DEFAULT_BPM = 120;
  const loadedBpm = localStorage.getItem(BPM_STORAGE_KEY);
  // TODO handle nan
  const [beatDelayMs, setBeatDelayMs] = useState(
    (60 * 1000) / (loadedBpm === null ? DEFAULT_BPM : parseFloat(loadedBpm)),
  );
  const [beatState, setBeatState] = useState<BeatState>(BeatState.Paused);
  const [beatMode, _setBeatMode] = useState<BeatMode>(BeatMode.Noise); // TODO allow config
  // array of 2/1/0 representing emphasis of beats within a measure. defaults to 2 0 1 0 (4/4)
  const loadedMeter = localStorage.getItem(METER_STORAGE_KEY);
  // TODO handle error if not well-formed array
  const [beatEmphasis, _setBeatEmphasis] = useState<number[]>(
    loadedMeter === null ? [2, 0, 1, 0] : JSON.parse(loadedMeter),
  );
  const [nextBeat, _setNextBeat] = useState(0);
  // refs are necessary to keep playNote callback in sync, but state is necessary to keep UI display
  const nextBeatRef = useRef<number>(0);
  const beatEmphasisRef = useRef(beatEmphasis);
  const setNextBeat = useCallback((n: number) => {
    _setNextBeat(n);
    nextBeatRef.current = n;
  }, []);
  const setBeatEmphasis = useCallback((arr: number[]) => {
    _setBeatEmphasis(arr);
    beatEmphasisRef.current = arr;
    localStorage.setItem(METER_STORAGE_KEY, JSON.stringify(arr));
  }, []);
  const timerHandle = useRef<number | undefined>(undefined);
  // 60 bpm = 1 second; it's pretty safe to assume people aren't going slower than 30 bpm
  // (enforced by the MIN_BPM constant)
  const BEAT_TIMEOUT_MS = 2000;

  const baseClick = sfxr.toAudio(HIT_PARAMS_BASE);
  const strongNoise = sfxr.toAudio(HIT_CLICK_STRONG);
  const weakNoise = sfxr.toAudio(HIT_CLICK_WEAK);
  const playNote = useCallback(() => {
    let a = baseClick;
    if (beatMode === BeatMode.Noise) {
      a =
        beatEmphasisRef.current[nextBeatRef.current] > 0
          ? strongNoise
          : weakNoise;
    }
    a.play();
    setNextBeat((nextBeatRef.current + 1) % beatEmphasisRef.current.length);
  }, [beatMode]);

  // TODO track timestamp of last played track to avoid late samples excessively incrementing beat ctr
  const onTimingHit = useCallback(
    (now: number) => {
      // Cancel any existing setInterval operations, and play a beat immediately
      if (timerHandle.current !== null) {
        clearInterval(timerHandle.current);
        timerHandle.current = undefined;
      }
      playNote();
      // TODO use a sliding window (maybe last 8 samples?) to let people correct mistakes
      const lastHitSample =
        hitSamples.length > 0 ? hitSamples[hitSamples.length - 1] : undefined;
      if (lastHitSample === undefined) {
        setHitSamples([now]);
        setBeatState(BeatState.SampleWait);
      } else {
        // If BEAT_TIMEOUT_MS has elapsed, then clear old samples.
        const timedOut = now - lastHitSample > BEAT_TIMEOUT_MS;
        const newSamples = timedOut ? [now] : [...hitSamples, now];
        setHitSamples(newSamples);
        // Compute gaps between samples, and update the average bpm guess
        const gaps = [];
        for (let i = 1; i < newSamples.length; i++) {
          gaps.push(newSamples[i] - newSamples[i - 1]);
        }
        const meanGapMs = gaps.reduce((acc, x) => acc + x, 0) / gaps.length;
        const delay = timedOut ? (60 * 1000) / DEFAULT_BPM : meanGapMs;
        // convert ms per beat to beats per minute
        setBeatDelayMs(delay);
        localStorage.setItem(
          BPM_STORAGE_KEY,
          JSON.stringify((60 * 1000) / meanGapMs),
        );
        if (newSamples.length >= 4) {
          setBeatState(BeatState.Playing);
          timerHandle.current = setInterval(playNote, delay);
        }
      }
    },
    [hitSamples],
  );

  // The pause button cancels the existing timeout. When the metronome resumes, the first beat is
  // relative to when the button was pressed.
  const togglePause = useCallback(() => {
    if (beatState === BeatState.Paused) {
      playNote();
      setBeatState(BeatState.Playing);
      timerHandle.current = setInterval(playNote, beatDelayMs);
    } else {
      clearInterval(timerHandle.current);
      timerHandle.current = undefined;
      setBeatState(BeatState.Paused);
    }
  }, [beatState]);

  const currentBeat =
    (nextBeat - 1 + beatEmphasis.length) % beatEmphasis.length;
  const beatDisplayString = currentBeat + 1;
  const beatStyle: React.CSSProperties = {
    fontWeight:
      currentBeat === 0 ? 800 : beatEmphasis[currentBeat] > 0 ? 500 : undefined,
    color:
      currentBeat === 0
        ? "var(--accent)"
        : beatEmphasis[currentBeat] > 0
          ? "var(--text-h)"
          : undefined,
  };

  return (
    <div>
      <div id="beat-display" style={beatStyle}>
        {beatDisplayString}
      </div>
      <div>
        <button type="button" onClick={togglePause}>
          play/pause
        </button>
      </div>
      <section id="center">
        <button type="button" onClick={() => onTimingHit(performance.now())}>
          Press to sync
        </button>
        <div>bpm: {(60 * 1000) / beatDelayMs}</div>
        <div>
          beat: {beatDisplayString} / {beatEmphasis.length}
        </div>{" "}
        {/* renders as 1-indexed */}
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            justifySelf: "center",
          }}
        >
          meter:
          <div style={{ display: "flex", flexDirection: "row" }}>
            {
              // TODO make checkboxes tri-state
              beatEmphasis.map((strength, i) => (
                <div key={`meter-${i}`}>
                  <input
                    type="checkbox"
                    checked={strength > 0}
                    onChange={(e) => {
                      const isStrong = e.target.checked;
                      const newBeatEmphasis = [...beatEmphasis];
                      newBeatEmphasis[i] = isStrong ? 2 : 0;
                      setBeatEmphasis(newBeatEmphasis);
                      setNextBeat(0);
                    }}
                  />
                </div>
              ))
            }
          </div>
        </div>
        <input
          id="beats"
          type="number"
          min={1}
          max={24}
          defaultValue={beatEmphasis.length}
          onChange={(e) => {
            const value = e.target.valueAsNumber;
            if (!e.target.validity.valid) {
              // TODO suppress change event somehow
              return;
            }
            if (value > beatEmphasis.length) {
              setBeatEmphasis(
                beatEmphasis.concat(Array(value - beatEmphasis.length).fill(0)),
              );
            } else if (value < beatEmphasis.length) {
              setBeatEmphasis(beatEmphasis.slice(0, value));
            }
          }}
        />
        <label htmlFor="beats">beats per measure</label>
      </section>
      <section id="debug">
        <h3>DEBUG</h3>
        <div>samples: {hitSamples.map((n) => n.toFixed(2)).join(", ")}</div>
        <div>state: {beatState}</div>
      </section>
    </div>
  );
}

export default App;
