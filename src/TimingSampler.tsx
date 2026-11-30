import {
  useCallback,
  useEffect,
  useState,
  useRef,
  type RefObject,
} from "react";
import { BPM_STORAGE_KEY, DEFAULT_BPM, interactVerb } from "./data";

// 60 bpm = 1 second; it's pretty safe to assume people aren't going slower than 30 bpm
// (TODO: enforce by the MIN_BPM constant)
const BEAT_TIMEOUT_MS = 2000;

export function TimingSampler(props: {
  timerHandle: RefObject<number | undefined>;
  playNote: (i: number | undefined) => void;
  setBeatDelayMs: (n: number) => void;
  beatsToSample: number;
  restartBeatCounter: () => void;
  isActive: boolean;
  syncEndTransition: (timedOut: boolean) => void;
}) {
  // TODO track timestamp of last played track to avoid late samples excessively incrementing beat ctr
  const timerHandle = props.timerHandle;
  const playNote = props.playNote;
  // timestamps when the user clicked a button; used to guess a tempo
  const [hitSamples, setHitSamples] = useState<number[]>([]);
  // TODO trigger timeout if no input received
  const onTimingHit = useCallback(
    (now: number) => {
      // Cancel any existing setInterval operations, and play a beat immediately
      clearInterval(timerHandle.current);
      // TODO use a sliding window (maybe last 8 samples?) to let people correct mistakes
      const lastHitSample =
        hitSamples.length > 0 ? hitSamples[hitSamples.length - 1] : undefined;
      const timedOut =
        lastHitSample !== undefined && now - lastHitSample > BEAT_TIMEOUT_MS;
      playNote(timedOut ? 0 : undefined);
      if (lastHitSample === undefined) {
        setHitSamples([now]);
        // TODO activate transition if beatsToSample is 1
      } else {
        // If BEAT_TIMEOUT_MS has elapsed, then clear old samples.
        const newSamples = timedOut ? [now] : [...hitSamples, now];
        if (timedOut) {
          props.restartBeatCounter();
        }
        setHitSamples(newSamples);
        // Compute gaps between samples, and update the average bpm guess
        const gaps = [];
        for (let i = 1; i < newSamples.length; i++) {
          gaps.push(newSamples[i] - newSamples[i - 1]);
        }
        const meanGapMs = gaps.reduce((acc, x) => acc + x, 0) / gaps.length;
        const delay = timedOut ? (60 * 1000) / DEFAULT_BPM : meanGapMs;
        // convert ms per beat to beats per minute
        props.setBeatDelayMs(delay);
        localStorage.setItem(
          BPM_STORAGE_KEY,
          JSON.stringify((60 * 1000) / meanGapMs),
        );
        if (newSamples.length >= props.beatsToSample) {
          props.syncEndTransition(false);
          timerHandle.current = setInterval(playNote, delay);
        }
      }
    },
    [hitSamples],
  );
  const syncRef = useRef<HTMLDivElement>(null);
  // state hack to ensure the sync div receives focus instead of the main page
  useEffect(() => {
    if (props.isActive) {
      syncRef.current?.focus({ preventScroll: true });
    }
  }, [props.isActive]);
  const sampleCount = hitSamples.length;
  return (
    <div
      id="sync-window"
      className="subpane"
      ref={syncRef}
      tabIndex={-1}
      onPointerDown={(e) => {
        onTimingHit(performance.now());
        e.stopPropagation();
      }}
      onPointerMove={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === " ") {
          onTimingHit(performance.now());
        }
        if (e.key === "Escape") {
          props.syncEndTransition(false);
        }
        e.stopPropagation();
      }}
    >
      <h2>{interactVerb} to sync</h2>
      <div id="sync-beat-indicator">
        {Array(props.beatsToSample)
          .fill(0)
          .map((_, i) => (
            // TODO add transition for opacity, and line breaks where appropriate
            <h2
              style={{ opacity: sampleCount > i ? 1 : 0.5 }}
              key={`beatsync-${i}`}
            >
              {i + 1}
            </h2>
          ))}
      </div>
    </div>
  );
}
