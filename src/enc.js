// How a stored FX value is shown.
// enc(param, fxName) -> { min, max, show(v), labels?, guess }
//   min/max: stored range; labels: one label per stored value (from 0)
//   guess: range or labels not confirmed by the guide and factory values
//
// Ranges come from the Parameter Guide (eng04). Offsets are checked against
// factory values in unused memories: the most common stored value matches
// the guide default (e.g. TREMOLO RATE 85 is stored as 99 = 14 + 85).

const nums = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i));
// Note values: order from rc505mk2-mcp, count fixed by the factory values (3 + 11 = 14).
const NOTES = ['1/2', '1/2.', '1/2T', '1/4', '1/4.', '1/4T', '1/8', '1/8.', '1/8T', '1/16', '1/32'];
const MEAS = ['4MEAS', '2MEAS', '1MEAS'];
// Note names spelled as the keys are (the spelling with fewer sharps / flats as a major key; F# over Gb).
const PITCH = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const KEYS = ['C (Am)', 'D♭ (B♭m)', 'D (Bm)', 'E♭ (Cm)', 'E (C♯m)', 'F (Dm)', 'F♯ (D♯m)', 'G (Em)', 'A♭ (Fm)', 'A (F♯m)', 'B♭ (Gm)', 'B (G♯m)'];

const labelList = (labels, guess = false) => ({ min: 0, max: labels.length - 1, labels, show: v => labels[v] ?? `?${v}`, guess });
const range = (min, max, show = String, guess = false) => ({ min, max, show, guess });
const offset = (k, lo, hi, unit = '') => range(lo - k, hi - k, v => `${v + k > 0 && lo < 0 ? '+' : ''}${v + k}${unit}`);

// Delay / roll time: stored 0..10 = note values, then ms = stored - 11 (DELAY TIME 200 ms is stored as 211).
const msOrNote = (labels, maxMs) => ({
  ...range(0, maxMs + 11, v => (v <= 10 ? labels[v] : `${v - 11} ms`)),
  split: { fixed: labels.length, lo: 12, unit: 'ms' },
});

// RATE-like: note/measure values first, then a plain number.
const syncOrNum = (fixed, guess = false) => ({
  ...labelList([...fixed, ...nums(0, 100)], guess),
  split: { fixed: fixed.length, lo: fixed.length, unit: 'Value' },
});

const special = {
  reverseRateValue: syncOrNum([...MEAS, ...NOTES]),
  reverseSeqRate: syncOrNum([...MEAS, ...NOTES], true),
  reverseStepRateValue: syncOrNum(['OFF', ...MEAS, ...NOTES]),
  reverseEqGain: offset(-20, -20, 20, ' dB'),
  reverseCentered50: offset(-50, -50, 50),
  reverseCentered10: offset(-10, -10, 10),
  reverseTransposeSemi: offset(-12, -12, 12),
  reversePitchBendOct: { ...offset(-3, -3, 4, ' OCT'), pick: true },
  reverseCompThreshold: offset(-30, -30, 0, ' dB'),
  reverseCompGain20: range(0, 20, v => `+${v} dB`),
  reverseSeqMax: { ...offset(1, 1, 16), pick: true },          // a count
  reverseDensity: offset(1, 1, 10),
  reverseDuty: offset(1, 1, 99),
  reverseRadioLoFi: offset(1, 1, 10),
  reverseSpeed10: range(0, 10),
  reverseELevel120: range(0, 120),
  reversePreampGainValue: range(0, 120),
  reversePreDelay: range(0, 500, v => `${v} ms`),
  reverseReverbTime: range(1, 100, v => `${(v / 10).toFixed(1)} s`),
  reverseGateTime: range(1, 10, v => `${(v / 10).toFixed(1)} s`),
  reverseInitPhase: { ...range(0, 12, v => `${v * 15}°`), pick: true },
  reverseLofiSampleRate: { ...range(0, 31, v => (v ? `1/${v + 1}` : 'OFF')), pick: true },
  reverseDelayTime: msOrNote(ENC_LABELS.reverseDelayTime, 2000),
  reverseRollTime: msOrNote(ENC_LABELS.reverseRollTime, 1000),
  // C1..G9: picked as note name + octave
  reverseOscBotNote: { ...labelList(Array.from({ length: 104 }, (_, i) => `${PITCH[i % 12]}${Math.floor(i / 12) + 1}`)), note: true },
  reverseNoteValue: labelList(PITCH),   // ROBOT NOTE
  // KEY / SCALE: the guide gives "C (Am)–B (G#m)" (the two ends only); the names in between are
  // the usual key names with the relative minor, in the guide's format.
  reverseKeyValue: labelList(KEYS),
  reverseElectricScale: labelList(['CHROMATIC', ...KEYS]),
  // guide says 1-16, but factory value is 20: range not known
  reverseFeedback16: range(0, 100, String, true),
};

function enc(p, fxName) {
  if (p.enc === 'reverseNum') {
    const g = GUIDE_RANGE[`${fxName}|${p.name}`];
    if (!g) return range(0, 100, String, true);
    // a repeat count with INF is a count -> list
    return g.inf ? { ...range(g.min, g.max + 1, v => (v > g.max ? 'INF' : String(v))), pick: true } : range(g.min, g.max);
  }
  if (special[p.enc]) return special[p.enc];
  const labels = ENC_LABELS[p.enc];
  if (labels) return labelList(labels);
  return range(0, 127, String, true);
}
