export const DEFAULT_BPM = 120;
export const AUTO_TRANSITION_MS = 100;
export const METER_STORAGE_KEY = "savedMeter";
export const BPM_STORAGE_KEY = "savedBpm";
export const isMobile = window.matchMedia("(max-width: 768px)").matches;
export const interactVerb = isMobile ? "tap" : "click or press SPACE";
