// System settings (SYSTEM1/2.RC0), mapped from the Parameter Guide "System Settings (MENU)".
//
// Each section of the file lists its values as tags A, B, C... The mapping follows the guide's
// order where the factory values agree with the guide's defaults:
//   - EQ (12 channels): all 12 values match the guide's defaults in order (SW .. HI CUT).
//   - INPUT, OUTPUT, MASTER FX, MIXER, USB, MIDI: consistent with the defaults, but some are
//     not settled by the data alone; those are marked guess (shown with "?").
// Sections that do not follow the guide's order (SETUP, PREF, ROUTING, CTL FUNC, ASSIGN, COLOR)
// are left out until they are checked on the unit.

const onoff = () => ({ ...labelList(['OFF', 'ON']) });
const lvl200 = () => range(0, 200);
const guess = e => ({ ...e, guess: true });
const EQF = ENC_LABELS.reverseEqFreq;            // 20.0 Hz .. 12.5 kHz
const LO_CUT = ['FLAT', ...EQF.slice(0, EQF.indexOf('800 Hz') + 1)];
const HI_CUT = [...EQF.slice(EQF.indexOf('630 Hz')), 'FLAT'];
const ch16 = () => ({ ...offset(1, 1, 16), pick: true });

// [section, tag, label, encoding]
const SYS = {
  input: [
    ['INPUT', 'A', 'Phantom MIC1', onoff()],
    ['INPUT', 'B', 'Phantom MIC2', onoff()],
    ['INPUT', 'C', 'INST1 Gain', labelList(['INST', 'LINE'])],
    ['INPUT', 'D', 'INST2 Gain', labelList(['INST', 'LINE'])],
    ['INPUT', 'E', 'Stereo Link MIC', onoff()],
    ['INPUT', 'F', 'Stereo Link INST1', onoff()],
    ['INPUT', 'G', 'Stereo Link INST2', onoff()],
    ['INPUT', 'H', 'MIC1 Comp', guess({ ...range(0, 100, v => (v ? String(v) : 'OFF')) })],
    ['INPUT', 'I', 'MIC2 Comp', guess({ ...range(0, 100, v => (v ? String(v) : 'OFF')) })],
    ['INPUT', 'J', 'MIC1 NS', guess(range(0, 100))],
    ['INPUT', 'K', 'MIC2 NS', guess(range(0, 100))],
    ['INPUT', 'L', 'INST1 NS', guess(range(0, 100))],
    ['INPUT', 'M', 'INST2 NS', guess(range(0, 100))],
  ],
  output: [
    ['OUTPUT', 'A', 'Output Knob', guess(labelList(['ALL', 'MASTER', 'PHONES', 'OFF']))],
    ['OUTPUT', 'B', 'Stereo Link MAIN', onoff()],
    ['OUTPUT', 'C', 'Stereo Link SUB1', onoff()],
    ['OUTPUT', 'D', 'Stereo Link SUB2', onoff()],
    ['MASTER_FX', 'A', 'Master Comp', { ...range(0, 40, v => (v ? String(v) : 'OFF')) }],
    ['MASTER_FX', 'B', 'Master Reverb', range(0, 40)],
    ['MASTER_FX', 'C', 'Master FX Insert', guess(labelList(['MAIN-L', 'MAIN-R', 'SUB1-L', 'SUB1-R', 'SUB2-L', 'SUB2-R', 'OFF']))],
  ],
  mixer: [
    ['MIXER', 'A', 'MIC1 In', lvl200()], ['MIXER', 'B', 'MIC1 Mute', guess(onoff())],
    ['MIXER', 'C', 'MIC2 In', lvl200()], ['MIXER', 'D', 'MIC2 Mute', guess(onoff())],
    ['MIXER', 'E', 'INST1-L In', lvl200()], ['MIXER', 'F', 'INST1-L Mute', guess(onoff())],
    ['MIXER', 'G', 'INST1-R In', lvl200()], ['MIXER', 'H', 'INST1-R Mute', guess(onoff())],
    ['MIXER', 'I', 'INST2-L In', lvl200()], ['MIXER', 'J', 'INST2-L Mute', guess(onoff())],
    ['MIXER', 'K', 'INST2-R In', lvl200()], ['MIXER', 'L', 'INST2-R Mute', guess(onoff())],
    ['MIXER', 'M', 'MAIN-L Out', lvl200()], ['MIXER', 'N', 'MAIN-R Out', lvl200()],
    ['MIXER', 'O', 'SUB1-L Out', lvl200()], ['MIXER', 'P', 'SUB1-R Out', lvl200()],
    ['MIXER', 'Q', 'SUB2-L Out', lvl200()], ['MIXER', 'R', 'SUB2-R Out', lvl200()],
    ['MIXER', 'S', 'Loop Out', guess(lvl200())],
    ['MIXER', 'T', 'Rhythm Out', guess(lvl200())],
    ['MIXER', 'U', 'Phones Out', guess(lvl200())],
    ['MIXER', 'V', 'Master Out', guess(lvl200())],
  ],
  midi: [
    ['MIDI', 'A', 'Rx Ch Ctl', ch16()],
    ['MIDI', 'C', 'Rx Ch Rhythm', ch16()],
    ['MIDI', 'D', 'Rx Ch Voice', ch16()],
    ['MIDI', 'E', 'Tx Ch', labelList([...Array.from({ length: 16 }, (_, i) => String(i + 1)), 'RX CTL'])],
    ['MIDI', 'F', 'Sync Clock', guess(labelList(['AUTO', 'INTERNAL', 'MIDI', 'USB (AUTO)']))],
    ['MIDI', 'G', 'Clock Out', guess(onoff())],
    ['MIDI', 'H', 'Sync Start', guess(labelList(['OFF', 'ALL', 'RHYTHM']))],
    ['MIDI', 'I', 'PC Out', guess(onoff())],
    ['MIDI', 'J', 'Thru MIDI In', guess(labelList(['OFF', 'MIDI OUT', 'USB OUT', 'USB & MIDI']))],
    ['MIDI', 'K', 'Thru USB In', guess(labelList(['OFF', 'MIDI OUT', 'USB OUT', 'USB & MIDI']))],
    ['USB', 'B', 'USB Audio Mode', labelList(['GENERIC', 'VENDOR'])],
    ['USB', 'C', 'USB Routing', labelList(['LINE OUT', 'SUB MIX', 'LOOP IN'])],
    ['USB', 'D', 'USB Input Level', lvl200()],
    ['USB', 'E', 'USB Output Level', lvl200()],
  ],
};

// EQ: the same 12 values for each input and output
const EQ_CHANNELS = [
  ['EQ_MIC1', 'MIC1'], ['EQ_MIC2', 'MIC2'], ['EQ_INST1L', 'INST1-L'], ['EQ_INST1R', 'INST1-R'],
  ['EQ_INST2L', 'INST2-L'], ['EQ_INST2R', 'INST2-R'], ['EQ_MAINOUTL', 'MAIN-L'], ['EQ_MAINOUTR', 'MAIN-R'],
  ['EQ_SUBOUT1L', 'SUB1-L'], ['EQ_SUBOUT1R', 'SUB1-R'], ['EQ_SUBOUT2L', 'SUB2-L'], ['EQ_SUBOUT2R', 'SUB2-R'],
];
const EQ_DEF = {
  A: ['SW', onoff()],
  B: ['LO', offset(-20, -20, 20, ' dB')],
  C: ['HI', offset(-20, -20, 20, ' dB')],
  D: ['Lo-Mid Freq', labelList(EQF)],
  E: ['Lo-Mid Q', labelList(ENC_LABELS.reverseEqQ)],
  F: ['LO-MID', offset(-20, -20, 20, ' dB')],
  G: ['Hi-Mid Freq', labelList(EQF)],
  H: ['Hi-Mid Q', labelList(ENC_LABELS.reverseEqQ)],
  I: ['HI-MID', offset(-20, -20, 20, ' dB')],
  J: ['LEVEL', offset(-20, -20, 20, ' dB')],
  K: ['Lo Cut', labelList(LO_CUT)],
  L: ['Hi Cut', labelList(HI_CUT)],
};
