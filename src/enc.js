// How a stored number is shown, per encoding name from fxdefs.js.
// Returns { min, max, show(v) -> string, guess } ; guess = range not confirmed.
import { ENC_LABELS } from './fxdefs.js';

const plain = (min, max, guess = true) => ({ min, max, show: v => String(v), guess });
const offset = (k, max) => ({ min: 0, max, show: v => String(v + k), guess: false });

const special = {
  reverseNum: plain(0, 100),
  reverseRateValue: plain(0, 120),      // notes / MEAS part not decoded yet
  reverseStepRateValue: plain(0, 120),
  reverseSeqRate: plain(0, 120),
  reversePreDelay: plain(0, 100),
  reverseSpeed10: plain(0, 100),
  reverseELevel120: plain(0, 120, false),
  reverseCompGain20: plain(0, 20, false),
  reversePreampGainValue: plain(0, 120, false),
  reverseFeedback16: plain(1, 16, false),
  reverseEqGain: offset(-20, 40),
  reverseCentered50: offset(-50, 100),
  reverseCentered10: offset(-10, 20),
  reverseTransposeSemi: offset(-12, 24),
  reversePitchBendOct: offset(-3, 7),
  reverseCompThreshold: offset(-30, 30),
  reverseSeqMax: offset(1, 15),
  reverseDensity: { min: 0, max: 9, show: v => String(v + 1), guess: true },
  reverseDuty: { min: 0, max: 99, show: v => String(v + 1), guess: true },
  reverseRadioLoFi: { min: 0, max: 9, show: v => String(v + 1), guess: true },
  reverseReverbTime: { min: 0, max: 100, show: v => (v / 10).toFixed(1) + 's', guess: true },
  reverseGateTime: { min: 0, max: 100, show: v => (v / 10).toFixed(1) + 's', guess: true },
  reverseInitPhase: { min: 0, max: 24, show: v => `${v * 15}°`, guess: true },
  reverseLofiSampleRate: { min: 0, max: 31, show: v => (v ? `1/${v + 1}` : 'OFF'), guess: true },
  reverseDelayTime: { min: 0, max: 2010, show: v => (v <= 10 ? ENC_LABELS.reverseDelayTime[v] : `${v - 10}ms`), guess: true },
  reverseRollTime: { min: 0, max: 2010, show: v => (v <= 10 ? ENC_LABELS.reverseRollTime[v] : `${v - 10}ms`), guess: true },
};

export function enc(name) {
  if (special[name]) return special[name];
  const labels = ENC_LABELS[name];
  if (labels) return { min: 0, max: labels.length - 1, show: v => labels[v] ?? `?${v}`, labels, guess: false };
  return plain(0, 127);
}
