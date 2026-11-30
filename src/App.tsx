import { useEffect, useState, useCallback, useRef } from "react";
// @ts-expect-error
import { sfxr } from "jsfxr";
import { FaPause, FaVolumeHigh, FaVolumeXmark } from "react-icons/fa6";
import { TimingSampler } from "./TimingSampler";
import {
  DEFAULT_BPM,
  METER_STORAGE_KEY,
  BPM_STORAGE_KEY,
  interactVerb,
  AUTO_TRANSITION_MS,
  isMobile,
} from "./data";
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

enum ActiveView {
  Home,
  Sync,
  Settings,
  Transition,
}

enum TouchState {
  NoTouch,
  WaitingHold,
  Holding,
}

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

function unlockMediaAudio() {
  if (!isMobile) {
    return;
  }
  // on iOS, volume is tied to whether ringer is on silent if we don't do this
  // @ts-expect-error
  if (navigator.audioSession) {
    // @ts-expect-error
    navigator.audioSession.type = "playback";
  }
}

function App() {
  const [activeView, setActiveView] = useState<ActiveView>(ActiveView.Home);
  // TODO enforce min/max BPM
  // const MIN_BPM = 30;
  // const MAX_BPM = 360;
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
  const timerHandle = useRef<number | undefined>(undefined); // click track

  const transitionTimerHandle = useRef<number | undefined>(undefined); // state change animations

  // When the user touches the screen, track the location of the press to allow for subsequent drags.
  // For now, the only gestures are drag down (menu from top of page) to initiate sync, and drag up
  // (menu from bottom of page) to check settings.
  // Any presses that last less than 200 ms are treated as taps to trigger pause/play.
  const [touchState, setTouchState] = useState<TouchState>(TouchState.NoTouch);
  const HOLD_DETECTION_MS = 200;
  const ptrDownY = useRef(0);
  const holdTimer = useRef<number | undefined>(undefined);
  const [dy, setDy] = useState(0);
  const transitionSides = useRef("ns");
  // TODO change w/ useEffect on window resize
  const SWIPE_VERTICAL_THRESH_PX =
    (window.visualViewport?.height ?? window.innerHeight) * 0.3;
  const absDy = Math.abs(dy);
  // Easing curve scales steeply so late part of transition covers screen most dramatically
  function easeIn(n: number) {
    return 0.8 * Math.E ** (3 * Math.min(n, 1) - 1.5);
  }
  function easeOut(n: number) {
    return 0.8 * Math.E ** (-3 * Math.min(n, 1) - 1.5);
  }
  const stretchRatio = absDy / SWIPE_VERTICAL_THRESH_PX;
  // If a drag gesture is below this threshold in length, show both directional swipe hints.
  // Per desmos, the intersection of the easing functions is approximately
  // (0.037191,0.199574)
  const easeInThresh = 0.037191;
  // negative dy = pulling up, so grow bot and hide top
  const topStretchPct =
    absDy < easeInThresh
      ? easeOut(easeInThresh)
      : dy < 0
        ? easeOut(stretchRatio)
        : easeIn(stretchRatio);
  const botStretchPct =
    absDy < easeInThresh
      ? easeOut(easeInThresh)
      : dy < 0
        ? easeIn(stretchRatio)
        : easeOut(stretchRatio);

  const [startedPlay, setStartedPlay] = useState(false);

  function enterSync() {
    clearInterval(transitionTimerHandle.current);
    clearInterval(timerHandle.current);
    setNextBeat(0);
    setActiveView(ActiveView.Sync);
    setBeatState(BeatState.SampleWait);
  }

  function enterSettings() {
    // keep playing
    clearInterval(transitionTimerHandle.current);
    setActiveView(ActiveView.Settings);
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.currentTarget.focus({ preventScroll: true });
    e.preventDefault();
    if (activeView === ActiveView.Transition) {
      return;
    }
    if (!startedPlay) {
      setStartedPlay(true);
      unlockMediaAudio();
    }
    // TODO track pointer id so we don't freak out when multiple fingers are down
    ptrDownY.current = e.clientY;
    setDy(0);
    transitionSides.current = "ns";
    setTouchState(TouchState.WaitingHold);
    holdTimer.current = setTimeout(() => {
      setTouchState(TouchState.Holding);
    }, HOLD_DETECTION_MS);
  }

  function onPointerMove(e: React.PointerEvent) {
    if (
      touchState !== TouchState.NoTouch &&
      activeView !== ActiveView.Transition
    ) {
      const currDy = e.clientY - ptrDownY.current;
      setDy(currDy);
      if (SWIPE_VERTICAL_THRESH_PX < Math.abs(currDy)) {
        // trigger swipe transition
        setTouchState(TouchState.NoTouch);
        if (currDy > 0) {
          enterSync();
        } else if (currDy < 0) {
          enterSettings();
        }
      }
    }
  }

  function onPointerUp(_e: React.PointerEvent) {
    if (activeView === ActiveView.Transition) {
      return;
    }
    // If we did not beat the hold threshold, then assuming it's a pause/play input
    if (touchState === TouchState.WaitingHold) {
      togglePause();
    }
    setTouchState(TouchState.NoTouch);
    clearTimeout(holdTimer.current);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (activeView === ActiveView.Transition) {
      return;
    }
    if (!startedPlay) {
      setStartedPlay(true);
      unlockMediaAudio();
    }
    if (beatState !== BeatState.SampleWait && e.key === " ") {
      togglePause();
    }
    if (e.key === "y") {
      transitionSides.current = "n";
      setActiveView(ActiveView.Transition);
      setTouchState(TouchState.Holding);
      setDy(SWIPE_VERTICAL_THRESH_PX);
      transitionTimerHandle.current = setTimeout(() => {
        setTouchState(TouchState.NoTouch);
        enterSync();
      }, AUTO_TRANSITION_MS);
    } else if (e.key === "s") {
      transitionSides.current = "s";
      setActiveView(ActiveView.Transition);
      setTouchState(TouchState.Holding);
      setDy(-SWIPE_VERTICAL_THRESH_PX);
      transitionTimerHandle.current = setTimeout(() => {
        setTouchState(TouchState.NoTouch);
        enterSettings();
      }, AUTO_TRANSITION_MS);
    }
  }

  const baseClick = useRef(sfxr.toAudio(HIT_PARAMS_BASE));
  const strongNoise = useRef(sfxr.toAudio(HIT_CLICK_STRONG));
  const weakNoise = useRef(sfxr.toAudio(HIT_CLICK_WEAK));
  const [volume, _setVolume] = useState(1);
  const playNote = useCallback(
    (i: number | undefined = undefined) => {
      let a = baseClick;
      if (beatMode === BeatMode.Noise) {
        a =
          beatEmphasisRef.current[i ?? nextBeatRef.current] > 0
            ? strongNoise
            : weakNoise;
      }
      a.current.play();
      setNextBeat((nextBeatRef.current + 1) % beatEmphasisRef.current.length);
    },
    [beatMode],
  );

  function setVolume(v: number) {
    if (v > 1.5) {
      // clamp to prevent clipping
      v = 1.5;
    } else if (v < 0) {
      v = 0;
    }
    // TODO apply a curve to the gain so change feels more noticable
    _setVolume(v);
    baseClick.current.setVolume(v);
    strongNoise.current.setVolume(v);
    weakNoise.current.setVolume(v);
  }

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
  // TODO show current beat in small text when paused
  const beatDisplay =
    beatState === BeatState.Playing ? currentBeat + 1 : <FaPause />;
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

  // TODO make checkboxes tri-state
  const meterBoxes = beatEmphasis.map((strength, i) => (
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
        onPointerDown={(e) => e.stopPropagation()}
      />
    </div>
  ));
  const onBeatCountInput = (e: React.ChangeEvent<HTMLInputElement>) => {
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
  };

  const subtitle = (
    <div id="subtitle">
      {!startedPlay
        ? interactVerb + " to start"
        : `${((60 * 1000) / beatDelayMs).toFixed(2)} BPM`}
    </div>
  );

  const showSwipeLabel =
    touchState === TouchState.Holding && activeView !== ActiveView.Transition;

  const volumeSlider = (
    <div style={{ display: "inline-flex", gap: "1rem", alignItems: "center" }}>
      <input
        type="range"
        onPointerDown={(e) => e.stopPropagation()}
        id="volume-slider"
        name="volume-slider"
        min="0"
        max="1.5"
        step="0.1"
        value={volume}
        onChange={(e) => {
          setVolume(e.target.valueAsNumber);
        }}
      />
      <label htmlFor="volume-slider">
        {volume > 0 ? (
          <FaVolumeHigh style={{ display: "block" }} />
        ) : (
          <FaVolumeXmark style={{ display: "block" }} />
        )}
      </label>
    </div>
  );

  const settingsPaneRef = useRef<HTMLDivElement>(null);
  function exitSettings() {
    setTouchState(TouchState.Holding);
    setDy(-SWIPE_VERTICAL_THRESH_PX);
    transitionSides.current = "s";
    setActiveView(ActiveView.Transition);
    // tween in two parts to make the visual smoother
    requestAnimationFrame(() => {
      setDy(-(SWIPE_VERTICAL_THRESH_PX + easeInThresh) / 2);
      requestAnimationFrame(() => {
        setDy(-easeInThresh);
      });
    });
    transitionTimerHandle.current = setTimeout(() => {
      setTouchState(TouchState.NoTouch);
      setActiveView(ActiveView.Home);
    }, AUTO_TRANSITION_MS);
  }
  const settingsPane = (
    <div
      id="settings"
      className="subpane"
      ref={settingsPaneRef}
      tabIndex={-1}
      onPointerDown={(e) => {
        e.stopPropagation();
      }}
      onPointerMove={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          exitSettings();
        }
        e.stopPropagation();
      }}
    >
      <h2>settings</h2>
      {volumeSlider}
      <div
        style={{
          display: "inline-flex",
          flexDirection: "row",
          gap: "2vw",
        }}
      >
        <div>meter: </div>
        <div style={{ display: "flex", flexDirection: "row", gap: "1vw" }}>
          {meterBoxes}
        </div>
      </div>
      <div>
        <input
          id="beats"
          type="number"
          min={2}
          max={24}
          defaultValue={beatEmphasis.length}
          onChange={onBeatCountInput}
          onPointerDown={(e) => e.stopPropagation()}
        />
        <label htmlFor="beats"> beats per measure</label>
      </div>
      <div>
        <button onClick={() => exitSettings()}>go back</button>
        <div>(i'm too lazy to add the gesture rn)</div>
      </div>
      <div style={{ fontSize: "0.4em" }}>
        TODO list:
        <ul>
          <li>audio latency offset</li>
          <li>type to enter bpm</li>
          <li>other sounds</li>
          <li>better animations and stuff</li>
        </ul>
      </div>
    </div>
  );

  const mainRef = useRef<HTMLDivElement>(null);
  // autofocus is unreliable on divs, and we need the key listener active
  useEffect(() => {
    mainRef.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    // ensure the correct pane receives focus (sync is in a separate file, so it's handled there)
    if (activeView === ActiveView.Home) {
      mainRef.current?.focus({ preventScroll: true });
    } else if (activeView === ActiveView.Settings) {
      settingsPaneRef.current?.focus({ preventScroll: true });
    }
  }, [activeView]);
  return (
    <div
      id="main"
      ref={mainRef}
      tabIndex={-1}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
    >
      <div
        className={
          // TODO add FaGripLines as indicator
          "swipe-hint top" +
          (transitionSides.current.includes("n") &&
          touchState === TouchState.Holding
            ? " visible"
            : "") +
          (activeView === ActiveView.Transition ? " tweening" : "")
        }
        style={
          {
            "--peek": topStretchPct,
            zIndex: dy > 0 ? 1 : 0,
          } as React.CSSProperties
        }
      >
        {showSwipeLabel && (
          <span>
            S<u>Y</u>NC
          </span>
        )}
      </div>
      <div
        className={
          "swipe-hint bottom" +
          (transitionSides.current.includes("s") &&
          touchState === TouchState.Holding
            ? " visible"
            : "") +
          (activeView === ActiveView.Transition ? " tweening" : "")
        }
        style={
          {
            "--peek": botStretchPct,
            zIndex: dy < 0 ? 1 : 0,
          } as React.CSSProperties
        }
      >
        {showSwipeLabel && (
          <span>
            <u>S</u>ETTINGS
          </span>
        )}
      </div>
      {activeView === ActiveView.Sync && (
        <TimingSampler
          beatsToSample={beatEmphasis.length}
          isActive={activeView === ActiveView.Sync}
          playNote={playNote}
          setBeatDelayMs={setBeatDelayMs}
          restartBeatCounter={() => setNextBeat(1)}
          syncEndTransition={(timedOut: boolean) => {
            if (!startedPlay) {
              setStartedPlay(true);
              unlockMediaAudio();
            }
            if (!timedOut) {
              setBeatState(BeatState.Playing);
            }
            setTouchState(TouchState.Holding);
            setDy(SWIPE_VERTICAL_THRESH_PX);
            transitionSides.current = "n";
            setActiveView(ActiveView.Transition);
            // tween in two parts to make the visual smoother
            requestAnimationFrame(() => {
              setDy((SWIPE_VERTICAL_THRESH_PX + easeInThresh) / 2);
              requestAnimationFrame(() => {
                setDy(easeInThresh);
              });
            });
            transitionTimerHandle.current = setTimeout(() => {
              setTouchState(TouchState.NoTouch);
              setActiveView(ActiveView.Home);
            }, AUTO_TRANSITION_MS);
          }}
          timerHandle={timerHandle}
        />
      )}
      {activeView === ActiveView.Settings && settingsPane}
      <div id="beat-display">
        <span style={beatStyle}>{beatDisplay}</span>
        {subtitle}
      </div>
    </div>
  );
}

export default App;
