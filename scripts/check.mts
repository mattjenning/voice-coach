/**
 * Checks the pitch engine with made-up sound, so no phone or voice is needed.
 * Run with: node scripts/check.mts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { ANALYSIS_RATE, Framer, firstChannel, thinningFactor } from '../src/lib/frames.ts';
import {
  HOLD,
  NOT_HOLDING,
  advanceHold,
  compareToTarget,
  formatOctaves,
  type HoldState,
} from '../src/lib/hold.ts';
import { findNotes, mapMelody, steady, trackPitch, type MelodyNote } from '../src/lib/melody.ts';
import {
  centsBetween,
  formatCents,
  formatHz,
  hzToMidi,
  midiToHz,
  nearestNote,
  noteName,
} from '../src/lib/notes.ts';
import { PitchSmoother, detectPitch, level } from '../src/lib/pitch.ts';
import {
  HIGHEST_TONE,
  LOWEST_TONE,
  NO_RUN,
  SLIDE_SHAPE,
  VOICE_GAP_MS,
  VOLUME_TOLERANCE,
  currentStep,
  loudnessShare,
  noteStep,
  slideMidiAt,
  slideMs,
  slideStep,
  stepPath,
  volumeSteps,
  SLIDE_WAIT_MS,
  SONG_GRADING,
  GLIDE_TOLERANCE_CENTS,
  SLIDE_TOLERANCE_CENTS,
  pathToleranceCents,
  phraseStep,
  COUNTDOWN_MS,
  countdownShare,
  reachSteps,
  runReducer,
  timeLeftMs,
  type Run,
  type Step,
  type StepResult,
} from '../src/lib/exercise.ts';
import {
  LEVELS,
  NEW_PROGRESS,
  achievements,
  applyResults,
  ceiling,
  didPass,
  easierLevel,
  foundTop,
  isOpen,
  levelShift,
  levelSpan,
  levelSteps,
  outOfReach,
  nextLevel,
  parseProgress,
  usableHome,
  type Progress,
} from '../src/lib/progression.ts';
import { MAJOR_SCALE, SHIFTS, STARTS, canShift, canStartOn, scaleSteps } from '../src/lib/quick.ts';
import { grade, isPassing, noteScore, rangeSize, scoreGrade, summarize } from '../src/lib/report.ts';
import { DIFFICULTY, pathSound, slideSteps, stepLabel } from '../src/lib/slide.ts';
import { HIT_LEVELS, HIT_RUNS, HIT_TUNES, hitSteps, tunePlaces } from '../src/lib/hits.ts';
import { advice } from '../src/lib/coach.ts';
import {
  DAILY_RUNS,
  DAILY_SLIDES,
  NEW_DAILY,
  dailySets,
  dayKey,
  doneToday,
  finishDay,
  holdSeconds,
  nextDifficulty,
  parseDaily,
  streakNow,
} from '../src/lib/daily.ts';
import { voiceStart } from '../src/lib/quick.ts';
import {
  CHECKUP_DAYS,
  NEW_CHECKUPS,
  addCheckup,
  checkupBase,
  checkupDue,
  checkupLine,
  checkupSteps,
  nextCheckupDay,
  parseCheckups,
  scoreCheckup,
  shortDay,
} from '../src/lib/checkup.ts';
import {
  AMAZING_GRACE,
  OCTAVES,
  PASSES_TO_MASTER,
  addPasses,
  inOctave,
  isClean,
  lineMastered,
  lineStep,
  nextLine,
  noPasses,
  parseOctave,
  parsePasses,
  songMastered,
  songSteps,
} from '../src/lib/song.ts';
import { readWav, writeWav } from '../src/lib/wav.ts';
import { overtoneGains } from '../src/lib/timbre.ts';

/** A repeatable stand-in for Math.random, so a failing check fails every time. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/**
 * A voice-like tone: a fundamental plus overtones, with optional hiss.
 * `overtones` lists the loudness of each one, starting with the fundamental.
 */
function tone(
  hz: number,
  sampleRate: number,
  count: number,
  overtones: number[] = [1],
  noise = 0,
  random: () => number = seeded(1),
): Float32Array {
  const out = new Float32Array(count);
  const total = overtones.reduce((sum, value) => sum + Math.abs(value), 0);
  for (let i = 0; i < count; i++) {
    let sample = 0;
    for (let k = 0; k < overtones.length; k++) {
      sample += overtones[k] * Math.sin((2 * Math.PI * hz * (k + 1) * i) / sampleRate);
    }
    out[i] = (0.5 * sample) / total + noise * (random() * 2 - 1);
  }
  return out;
}

// --- Notes -----------------------------------------------------------------

assert.equal(hzToMidi(440), 69);
assert.equal(Math.round(midiToHz(60) * 100) / 100, 261.63);
assert.equal(noteName(69), 'A4');
assert.equal(noteName(60), 'C4');
assert.equal(noteName(36), 'C2');
assert.equal(noteName(61), 'C♯4');
assert.equal(Math.round(centsBetween(880, 440)), 1200);
assert.equal(Math.round(centsBetween(midiToHz(70), midiToHz(69))), 100);

const slightlySharp = nearestNote(445);
assert.equal(slightlySharp.name, 'A4');
assert.ok(slightlySharp.cents > 19 && slightlySharp.cents < 20);
assert.equal(formatHz(130.81), '131 Hz');
assert.equal(formatCents(4, 25), 'in tune');
assert.equal(formatCents(31.6, 25), '32 cents sharp');
assert.equal(formatCents(-40, 25), '40 cents flat');

// --- Pitch detection -------------------------------------------------------

const RATE = ANALYSIS_RATE;
const FRAME = 1024;

assert.equal(level(new Float32Array(FRAME)), 0);
assert.equal(detectPitch(new Float32Array(FRAME), RATE), null, 'silence has no pitch');

const hiss = new Float32Array(FRAME);
const hissRandom = seeded(7);
for (let i = 0; i < FRAME; i++) hiss[i] = 0.3 * (hissRandom() * 2 - 1);
assert.equal(detectPitch(hiss, RATE), null, 'noise has no pitch');

// Every semitone from C2 to C6, as a pure tone, a voice-like tone, and a
// voice-like tone with hiss. Each must land within a few cents.
const VOICE = [1, 0.6, 0.4, 0.25, 0.15];
// A tone whose fundamental is weaker than its overtones, as low voices
// often are on a phone microphone.
const WEAK_FUNDAMENTAL = [0.3, 1, 0.7, 0.4];

let worst = { cents: 0, note: '', kind: '' };
for (let midi = 36; midi <= 84; midi++) {
  const hz = midiToHz(midi);
  const cases: [string, Float32Array][] = [
    ['pure', tone(hz, RATE, FRAME)],
    ['voice', tone(hz, RATE, FRAME, VOICE)],
    ['voice with hiss', tone(hz, RATE, FRAME, VOICE, 0.02, seeded(midi))],
    ['weak fundamental', tone(hz, RATE, FRAME, WEAK_FUNDAMENTAL)],
  ];
  for (const [kind, samples] of cases) {
    const pitch = detectPitch(samples, RATE);
    assert.ok(pitch, `${noteName(midi)} ${kind}: no pitch found`);
    const off = Math.abs(centsBetween(pitch.hz, hz));
    if (off > worst.cents) worst = { cents: off, note: noteName(midi), kind };
    assert.ok(off < 10, `${noteName(midi)} ${kind}: ${off.toFixed(1)} cents off (${pitch.hz.toFixed(1)} Hz)`);
  }
}

// Notes between the piano keys must read as between, not snap to a key.
for (const cents of [-40, -15, 15, 40]) {
  const hz = midiToHz(57) * 2 ** (cents / 1200);
  const pitch = detectPitch(tone(hz, RATE, FRAME, VOICE), RATE);
  assert.ok(pitch);
  assert.ok(Math.abs(centsBetween(pitch.hz, midiToHz(57)) - cents) < 5, `A3 ${cents} cents`);
}

// A clean note reports high clarity.
const clean = detectPitch(tone(220, RATE, FRAME, VOICE), RATE);
assert.ok(clean && clean.clarity > 0.9);

// --- Smoothing -------------------------------------------------------------

const smoother = new PitchSmoother(5, 3);
assert.equal(smoother.push(null), null);
for (const hz of [220, 221, 219, 220]) smoother.push(hz);
assert.equal(smoother.push(440), 220, 'one octave jump is thrown away');
assert.equal(smoother.push(null), 220, 'holds through a short gap');
smoother.push(null);
assert.equal(smoother.push(null), null, 'lets go after three gaps');

// --- Framing ---------------------------------------------------------------

assert.equal(thinningFactor(48_000), 3);
assert.equal(thinningFactor(44_100), 3);
assert.equal(thinningFactor(16_000), 1);
assert.equal(thinningFactor(8_000), 1);
assert.deepEqual([...firstChannel(new Float32Array([1, 9, 2, 9, 3, 9]), 2)], [1, 2, 3]);

const framer = new Framer(8, 4);
assert.equal(framer.push(new Float32Array([1, 2, 3, 4, 5, 6, 7])).length, 0);
const first = framer.push(new Float32Array([8, 9]));
assert.deepEqual(first.map((frame) => [...frame]), [[1, 2, 3, 4, 5, 6, 7, 8]]);
const second = framer.push(new Float32Array([10, 11, 12]));
assert.deepEqual(second.map((frame) => [...frame]), [[5, 6, 7, 8, 9, 10, 11, 12]]);

const merging = new Framer(4, 4);
// Groups of three are averaged, and a group split across two buffers still merges.
assert.equal(merging.push(new Float32Array([3, 3, 3, 6, 6]), 3).length, 0);
const merged = merging.push(new Float32Array([6, 9, 9, 9, 0, 3, 6]), 3);
assert.deepEqual(merged.map((frame) => [...frame]), [[3, 6, 9, 3]]);

// The whole path, as the phone will run it: 48,000 samples a second arriving
// in odd-sized buffers, thinned, framed, detected and smoothed.
{
  const phoneRate = 48_000;
  const factor = thinningFactor(phoneRate);
  const rate = phoneRate / factor;
  const sung = tone(midiToHz(55), phoneRate, phoneRate, VOICE, 0.01); // one second of G3
  const path = new Framer();
  const steady = new PitchSmoother();
  let reading: number | null = null;
  let frames = 0;
  for (let at = 0; at < sung.length; at += 4410) {
    for (const frame of path.push(sung.subarray(at, at + 4410), factor)) {
      frames++;
      const pitch = detectPitch(frame, rate);
      reading = steady.push(pitch ? pitch.hz : null);
    }
  }
  assert.ok(frames >= 28, `expected about 30 frames a second, got ${frames}`);
  assert.ok(reading !== null);
  assert.equal(nearestNote(reading).name, 'G3');
  assert.ok(Math.abs(nearestNote(reading).cents) < 5);
}

// --- The exercise ----------------------------------------------------------

const onTarget = compareToTarget(midiToHz(48), 48);
assert.equal(Math.round(onTarget.cents), 0);
assert.equal(onTarget.octaves, 0);
assert.ok(onTarget.inTune);

const octaveBelow = compareToTarget(midiToHz(48), 60);
assert.equal(octaveBelow.octaves, -1);
assert.ok(octaveBelow.inTune, 'the same note an octave down counts');
assert.ok(!compareToTarget(midiToHz(48), 60, false).inTune, 'unless any-octave is off');

const sharp = compareToTarget(midiToHz(48) * 2 ** (40 / 1200), 48);
assert.equal(Math.round(sharp.cents), 40);
assert.ok(!sharp.inTune);
assert.ok(compareToTarget(midiToHz(48) * 2 ** (-20 / 1200), 48).inTune);

assert.equal(formatOctaves(0), '');
assert.equal(formatOctaves(-1), 'one octave below');
assert.equal(formatOctaves(2), 'two octaves above');

let hold: HoldState = NOT_HOLDING;
hold = advanceHold(hold, false, 0);
assert.equal(hold.heldMs, 0);
hold = advanceHold(hold, true, 100);
hold = advanceHold(hold, true, 1100);
assert.equal(hold.heldMs, 1000);
assert.ok(!hold.done);
hold = advanceHold(hold, false, 1100 + HOLD.graceMs); // a brief slip
assert.equal(hold.heldMs, 1000, 'a short slip keeps the count');
hold = advanceHold(hold, true, 1500);
assert.equal(hold.heldMs, 1400);
hold = advanceHold(hold, true, 100 + HOLD.goalMs);
assert.ok(hold.done, 'held long enough');
assert.ok(advanceHold(hold, false, 99_999).done, 'done stays done');

let dropped: HoldState = advanceHold(NOT_HOLDING, true, 0);
dropped = advanceHold(dropped, true, 1000);
dropped = advanceHold(dropped, false, 1000 + HOLD.graceMs + 1); // a real break
assert.equal(dropped.heldMs, 0, 'a long break resets the count');
assert.equal(dropped.startedAt, null);

// --- Exercises: a list of steps the app works through by itself -------------

const hzOf = (midi: number, cents = 0) => midiToHz(midi) * 2 ** (cents / 1200);
const hear = (run: Run, hz: number | null, atMs: number) =>
  runReducer(run, { type: 'pitch', hz, atMs });
/** Sing one pitch steadily from `from` for `ms`, a reading every 100 ms. */
function singFor(run: Run, hz: number | null, from: number, ms: number): Run {
  let next = run;
  for (let at = from; at <= from + ms; at += 100) next = hear(next, hz, at);
  return next;
}

assert.equal(hear(NO_RUN, 220, 0), NO_RUN, 'nothing is scored before a start');
assert.equal(runReducer(NO_RUN, { type: 'start', steps: [] }), NO_RUN);
assert.equal(currentStep(NO_RUN), null);

{
  // Three notes: the first matched, the second missed, the third matched an octave down.
  const steps = [noteStep(60), noteStep(62), noteStep(64)];
  let run = runReducer(NO_RUN, { type: 'start', steps });
  assert.equal(run.phase, 'tone');
  assert.equal(run.turn, 1);
  assert.equal(currentStep(run)?.midi, 60);
  assert.equal(hear(run, hzOf(60), 0), run, 'nothing is scored while the tone plays');

  run = runReducer(run, { type: 'listen', atMs: 1000 });
  assert.equal(run.phase, 'listening');
  assert.equal(timeLeftMs(run), 3500);
  run = hear(run, hzOf(60, 60), 1100);
  run = hear(run, hzOf(60, -30), 1200);
  run = hear(run, hzOf(60, 80), 1300);
  assert.equal(Math.round(run.closest?.cents ?? 0), -30, 'the best attempt is kept');
  assert.equal(Math.round(run.reading?.cents ?? 0), 80);
  run = singFor(run, hzOf(60, 5), 1400, 2000);

  assert.equal(run.phase, 'tone', 'a match moves straight to the next tone');
  assert.equal(run.index, 1);
  assert.equal(run.turn, 2);
  assert.equal(run.results.length, 1);
  assert.ok(run.results[0].matched);
  assert.equal(run.results[0].sungMidi, 60);
  assert.equal(run.results[0].heldMs, 2000);
  assert.equal(run.hz, null, 'the new step starts clean');
  assert.equal(run.closest, null);

  run = runReducer(run, { type: 'listen', atMs: 10_000 });
  run = hear(run, hzOf(62, 45), 11_000);
  run = singFor(run, hzOf(62), 12_800, 700); // in tune, but too late to hold two seconds
  assert.equal(run.index, 2, 'time ran out and it moved on');
  assert.ok(!run.results[1].matched);
  assert.equal(Math.round(run.results[1].closestCents ?? 99), 0);
  assert.equal(run.results[1].heldMs, 700);

  run = runReducer(run, { type: 'listen', atMs: 20_000 });
  run = singFor(run, hzOf(52), 20_100, 2000); // E3 for an E4 target
  assert.equal(run.phase, 'done');
  assert.equal(run.turn, 3, 'no tone is due after the last step');
  assert.ok(run.results[2].matched, 'the same note an octave down counts');
  assert.equal(run.results[2].sungMidi, 52, 'and the report knows which octave was really sung');
  assert.equal(currentStep(run), null);
  assert.equal(hear(run, 220, 99_999), run);

  const card = summarize(run.results);
  assert.equal(card.attempted, 3);
  assert.equal(card.matched, 2);
  assert.equal(card.lowestSung, 52);
  assert.equal(card.highestSung, 60);
  assert.equal(rangeSize(card), 9);
  assert.equal(card.longestHoldMs, 2000);
  assert.ok(card.averageOffCents !== null && card.averageOffCents < 5);
  // Matched, missed-but-close (0 cents off, held 700 of 2000 ms), matched.
  assert.deepEqual(run.results.map(noteScore), [100, 68, 100]);
  assert.equal(card.score, 89);
  assert.equal(grade(card), 'B');

  // A second set starts a fresh run, and the session report joins both.
  const again = runReducer(run, { type: 'start', steps });
  assert.equal(again.results.length, 0);
  assert.equal(again.turn, 4, 'a new start is a new turn, so the tone plays');
  assert.equal(summarize([...run.results, ...run.results]).attempted, 6);
}

{
  // Silence all the way: only the clock moves it on.
  let run = runReducer(NO_RUN, { type: 'start', steps: [noteStep(60), noteStep(62)] });
  run = runReducer(run, { type: 'listen', atMs: 0 });
  run = runReducer(run, { type: 'tick', atMs: 2000 });
  assert.equal(timeLeftMs(run), 1500);
  run = runReducer(run, { type: 'tick', atMs: 3600 });
  assert.equal(run.index, 1);
  assert.deepEqual(
    [run.results[0].matched, run.results[0].closestCents, run.results[0].sungMidi],
    [false, null, null],
  );
  const stopped = runReducer(run, { type: 'stop' });
  assert.equal(stopped.phase, 'ready');
  assert.equal(stopped.results.length, 0);
  assert.equal(runReducer(stopped, { type: 'listen', atMs: 5 }), stopped, 'a late tone does not restart it');
  assert.equal(summarize([]).averageOffCents, null);
  assert.equal(grade(summarize([])), null);
  assert.equal(summarize([]).score, null);
  assert.equal(noteScore(run.results[0]), 0, 'a note never heard scores nothing');
}

{
  // A long hold needs the whole time, and a wobble out of tune starts it over.
  const step: Step = { midi: 57, holdMs: 5000, listenMs: 9000 };
  let run = runReducer(NO_RUN, { type: 'start', steps: [step] });
  run = runReducer(run, { type: 'listen', atMs: 0 });
  run = singFor(run, hzOf(57), 0, 3000);
  assert.equal(run.phase, 'listening', 'two seconds is not enough here');
  run = singFor(run, hzOf(57, 70), 3100, 500);
  assert.equal(run.hold.heldMs, 0);
  run = singFor(run, hzOf(57), 3700, 5000);
  assert.equal(run.phase, 'done');
  assert.ok(run.results[0].matched);
  assert.equal(run.results[0].heldMs, 5000);
}

{
  // "Any steady note": no target. Sliding around does not count; settling does.
  const step: Step = { midi: null, holdMs: 2000, listenMs: 8000 };
  let run = runReducer(NO_RUN, { type: 'start', steps: [step] });
  run = runReducer(run, { type: 'listen', atMs: 0 });
  run = singFor(run, hzOf(50), 0, 1000);
  assert.equal(run.settledMidi, 50);
  run = singFor(run, hzOf(53, 20), 1100, 1500); // moved to another note: count restarts
  assert.equal(run.phase, 'listening');
  assert.equal(run.settledMidi, 53);
  run = singFor(run, hzOf(53, -10), 2700, 600);
  assert.equal(run.phase, 'done');
  assert.ok(run.results[0].matched);
  assert.equal(run.results[0].sungMidi, 53);
}

// --- One note's grade -------------------------------------------------------

assert.deepEqual([100, 90, 89, 80, 79, 70, 69, 60, 59, 0].map(scoreGrade), [
  'A', 'A', 'B', 'B', 'C', 'C', 'D', 'D', 'F', 'F',
]);

// --- Slides ----------------------------------------------------------------

{
  const step = slideStep(60, 62); // C4 gliding up to D4
  const slide = step.slide!;
  const total = slideMs(slide);
  assert.equal(total, 3500);
  assert.equal(SLIDE_SHAPE.leadMs, 0, 'a slide glides from its first moment');
  assert.equal(slideMidiAt(60, slide, 0), 60);
  assert.equal(slideMidiAt(60, slide, 1500), 61, 'half way through the glide is half way between');
  assert.equal(slideMidiAt(60, slide, total), 62);
  assert.equal(stepLabel(step), 'C4 → D4');
  assert.equal(stepLabel(noteStep(60)), 'C4');

  /** Sing along a slide: `pitchAt` gives the note number sung at each moment, or null. */
  const follow = (startAt: number, pitchAt: (tMs: number) => number | null): Run => {
    let run = runReducer(NO_RUN, { type: 'start', steps: [step] });
    run = runReducer(run, { type: 'listen', atMs: 0 });
    for (let at = 100; at < startAt; at += 100) run = hear(run, null, at);
    for (let at = startAt; run.phase === 'listening' && at < 20_000; at += 100) {
      const midi = pitchAt(at - startAt);
      run = hear(run, midi === null ? null : hzOf(midi), at);
    }
    return run;
  };

  const perfect = follow(100, (t) => slideMidiAt(60, slide, t));
  assert.equal(perfect.phase, 'done');
  assert.equal(perfect.results[0].score, 100);
  assert.ok(perfect.results[0].matched);
  assert.equal(perfect.results[0].sungMidi, 60);
  assert.equal(noteScore(perfect.results[0]), 100);

  const lateStart = follow(1800, (t) => slideMidiAt(60, slide, t));
  assert.equal(lateStart.results[0].score, 100, 'the clock starts when the singer does');

  const octaveDown = follow(100, (t) => slideMidiAt(60, slide, t) - 12);
  assert.equal(octaveDown.results[0].score, 100, 'an octave down still counts');
  assert.equal(octaveDown.results[0].sungMidi, 48);

  // Staying on the first note: on the line for the lead-in and the first part of the glide.
  const stuck = follow(100, () => 60);
  const stuckScore = stuck.results[0].score ?? -1;
  assert.ok(stuckScore > 25 && stuckScore < 45, `staying put scored ${stuckScore}`);
  assert.ok(!stuck.results[0].matched);
  assert.ok((stuck.results[0].closestCents ?? 0) > 50);

  // Singing the slide well, then stopping half way.
  const halfway = follow(100, (t) => (t <= 1750 ? slideMidiAt(60, slide, t) : null));
  const halfScore = halfway.results[0].score ?? -1;
  assert.ok(halfScore > 45 && halfScore < 60, `stopping half way scored ${halfScore}`);

  const silent = follow(99_999, () => null);
  assert.equal(silent.results[0].score, 0);
  assert.equal(silent.results[0].closestCents, null);
  assert.equal(summarize(silent.results).score, 0);

  // A quick slide on cue, the way Slide mode and Today's practice run them:
  // five scale steps (nine half steps) up in about 3.75 seconds, gliding from the cue.
  {
    const quick: Step = { ...slideStep(60, 69), countdownMs: 1000, onCue: true };
    quick.slide!.glideMs = 3700;
    quick.listenMs = slideMs(quick.slide!) + 1000;
    /** The cue is at 1000. Start `startAfter` later, and trail the tone by `lagMs`. */
    const sing = (startAfter: number, lagMs: number) => {
      let r = runReducer(NO_RUN, { type: 'start', steps: [quick] });
      r = runReducer(r, { type: 'listen', atMs: 0 });
      for (let at = 50; r.phase === 'listening' && at < 20_000; at += 50) {
        const t = at - 1000;
        const sung = t < startAfter ? null : slideMidiAt(60, quick.slide!, Math.max(0, t - lagMs));
        r = hear(r, sung === null ? null : hzOf(sung), at);
      }
      return r.results[0].score ?? -1;
    };
    assert.equal(sing(0, 0), 100, 'right on the tone');
    // Trailing the tone by a fifth of a second is how a voice follows a glide.
    assert.ok(sing(0, 200) >= 95, `a fifth of a second behind scored ${sing(0, 200)}`);
    // Coming in 0.4 seconds after the cue is reaction time, not a mistake.
    assert.ok(sing(400, 150) >= 90, `a 0.4 second start scored ${sing(400, 150)}`);
    // But a whole second behind is not following it.
    assert.ok(sing(0, 1000) < 70, `a second behind scored ${sing(0, 1000)}`);
    // And silence after the first half second still counts against the singer.
    assert.ok(sing(1500, 0) < 80, `starting 1.5 seconds late scored ${sing(1500, 0)}`);
  }

  // If the microphone goes quiet mid-slide, the clock alone still ends it.
  let ticking = runReducer(NO_RUN, { type: 'start', steps: [step, step] });
  ticking = runReducer(ticking, { type: 'listen', atMs: 0 });
  ticking = hear(ticking, hzOf(60), 200);
  ticking = runReducer(ticking, { type: 'tick', atMs: 2000 });
  assert.equal(ticking.index, 0);
  ticking = runReducer(ticking, { type: 'tick', atMs: 3300 });
  assert.equal(ticking.index, 0);
  ticking = runReducer(ticking, { type: 'tick', atMs: 4300 });
  assert.equal(ticking.index, 1, 'four seconds after the first sound, it moves on');

  // The sets: seven slides each.
  // Up and down sets start from different notes, and never repeat a slide back to back.
  for (const order of ['up', 'down', 'random'] as const) {
    for (const level of ['easy', 'medium', 'hard'] as const) {
      for (let seed = 1; seed <= 20; seed++) {
        const set = slideSteps(48, order, level, seeded(seed));
        const labels = set.map(stepLabel);
        for (let i = 1; i < labels.length; i++) {
          assert.notEqual(labels[i], labels[i - 1], `${order} ${level}: no slide twice in a row`);
        }
        assert.ok(new Set(set.map((each) => each.midi)).size >= 3, `${order} ${level}: varied starts`);
        for (const each of set) {
          assert.equal(each.onCue, undefined, 'the clock starts when the voice is heard');
          assert.equal(each.countdownMs, undefined, 'no countdown (2026-12-10)');
          assert.equal(each.listenMs, slideMs(each.slide!) + SLIDE_WAIT_MS, 'time to come in, then the slide');
        }
      }
    }
  }
  const scaleNotes = MAJOR_SCALE.map((above) => 48 + above);
  for (const seed of [1, 2, 3, 4, 5]) {
    const any = slideSteps(48, 'random', 'hard', seeded(seed));
    assert.equal(any.length, 7);
    for (const each of any) {
      assert.ok(scaleNotes.includes(each.midi ?? -1) && scaleNotes.includes(each.slide!.toMidi));
      const far = each.slide!.viaMidi ?? each.slide!.toMidi;
      assert.notEqual(each.midi, far, 'a slide has to go somewhere');
    }
  }
  assert.notDeepEqual(
    slideSteps(48, 'random', 'hard', seeded(1)).map(stepLabel),
    slideSteps(48, 'random', 'hard', seeded(2)).map(stepLabel),
  );

  // A slide that turns: up from C4 to E4 and back.
  const arch = slideStep(60, 60, 64);
  const archSlide = arch.slide!;
  assert.equal(stepLabel(arch), 'C4 → E4 → C4');
  assert.equal(slideMidiAt(60, archSlide, 0), 60);
  assert.equal(slideMidiAt(60, archSlide, 750), 62, 'half way up');
  assert.equal(slideMidiAt(60, archSlide, 1500), 64, 'the turn, half way through the glide');
  assert.equal(slideMidiAt(60, archSlide, 2250), 62, 'half way back down');
  assert.equal(slideMidiAt(60, archSlide, 3500), 60);
  const archSound = trackPitch(pathSound(stepPath(arch)!, 12_000), 12_000).points;
  const top = archSound.find((point) => point.atMs >= 1500)?.hz ?? 0;
  assert.ok(Math.abs(centsBetween(top, midiToHz(64))) < 25, 'the sound peaks on E4');
  let archRun = runReducer(NO_RUN, { type: 'start', steps: [arch] });
  archRun = runReducer(archRun, { type: 'listen', atMs: 0 });
  for (let at = 100; archRun.phase === 'listening'; at += 100) {
    archRun = hear(archRun, hzOf(slideMidiAt(60, archSlide, at - 100)), at);
  }
  assert.equal(archRun.results[0].score, 100);
  // Singing only the way up, and staying at the top, loses the way down.
  let stayedUp = runReducer(NO_RUN, { type: 'start', steps: [arch] });
  stayedUp = runReducer(stayedUp, { type: 'listen', atMs: 0 });
  for (let at = 100; stayedUp.phase === 'listening'; at += 100) {
    stayedUp = hear(stayedUp, hzOf(slideMidiAt(60, archSlide, Math.min(at - 100, 1500))), at);
  }
  const stayedScore = stayedUp.results[0].score ?? -1;
  assert.ok(stayedScore > 50 && stayedScore < 70, `staying at the top scored ${stayedScore}`);

  // Difficulty: how far a slide may travel, how long it lasts, whether it may turn.
  const scaleIndex = (midi: number) => scaleNotes.indexOf(midi);
  for (const level of ['easy', 'medium', 'hard'] as const) {
    const rule = DIFFICULTY[level];
    let turning = 0;
    let uneven = 0;
    let longest = 0;
    let shortest = 99;
    const glides = new Set<number>();
    for (const order of ['up', 'down', 'random'] as const) {
      for (let seed = 1; seed <= 30; seed++) {
        const set = slideSteps(48, order, level, seeded(seed));
        assert.equal(set.length, 7);
        for (const each of set) {
          const far = each.slide!.viaMidi ?? each.slide!.toMidi;
          const travelled = Math.abs(scaleIndex(far) - scaleIndex(each.midi ?? -1));
          assert.ok(scaleIndex(far) >= 0 && scaleIndex(each.midi ?? -1) >= 0, 'stays on the scale');
          assert.ok(
            travelled >= rule.minSteps && travelled <= rule.maxSteps,
            `${level} ${order}: ${stepLabel(each)}`,
          );
          const usual = SLIDE_SHAPE.glideMs + rule.extraMs;
          assert.ok(
            each.slide!.glideMs >= usual * 0.74 && each.slide!.glideMs <= usual * 1.34,
            `${level} glide of ${each.slide!.glideMs} ms is near ${usual}`,
          );
          assert.equal(each.slide!.leadMs, 0, 'every slide starts gliding at once');
          glides.add(each.slide!.glideMs);
          longest = Math.max(longest, travelled);
          shortest = Math.min(shortest, travelled);
          if (each.slide!.viaMidi !== undefined) {
            turning++;
            assert.equal(order, 'random', 'only random slides turn');
            // Out one way, back the other, and the way back is its own size.
            const out = scaleIndex(far) - scaleIndex(each.midi ?? -1);
            const back = scaleIndex(each.slide!.toMidi) - scaleIndex(far);
            assert.ok(out * back < 0, `${stepLabel(each)} turns round`);
            assert.ok(Math.abs(back) >= rule.minSteps && Math.abs(back) <= rule.maxSteps, stepLabel(each));
            if (Math.abs(back) !== Math.abs(out)) uneven++;
          } else if (order !== 'random') {
            assert.equal(far > (each.midi ?? 0), order === 'up', `${order} slides go ${order}`);
          }
        }
      }
    }
    assert.equal(longest, rule.maxSteps, `${level} uses its whole reach`);
    assert.equal(shortest, rule.minSteps, `${level} never moves less than ${rule.minSteps}`);
    if (rule.turns) assert.ok(uneven > 10, 'many turning slides come back a different distance');
    assert.equal(turning > 0, rule.turns, `${level} ${rule.turns ? 'has' : 'has no'} turning slides`);
    assert.ok(glides.size >= 8, `${level} slides glide at many speeds (${glides.size})`);
  }
  // On average, harder slides still take longer.
  const average = (level: 'easy' | 'medium' | 'hard') => {
    const all = Array.from({ length: 20 }, (_, i) => slideSteps(48, 'random', level, seeded(i + 1))).flat();
    return all.reduce((sum, each) => sum + each.slide!.glideMs, 0) / all.length;
  };
  assert.ok(average('easy') < average('medium') && average('medium') < average('hard'));

  // On cue: the slide's clock starts when the countdown ends, not when the singer does.
  {
    // No mode uses a countdown since 2026-12-10, but the engine still supports one.
    const cued: Step = { ...slideSteps(48, 'up', 'easy', seeded(4))[0], countdownMs: COUNTDOWN_MS, onCue: true };
    const cuedPath = stepPath(cued)!;
    const sing = (lateBy: number) => {
      let run = runReducer(NO_RUN, { type: 'start', steps: [cued] });
      run = runReducer(run, { type: 'listen', atMs: 0 });
      assert.equal(run.slideStartedAt, COUNTDOWN_MS);
      for (let at = 100; run.phase === 'listening' && at < 20_000; at += 100) {
        const t = at - COUNTDOWN_MS;
        run = hear(run, t < lateBy ? null : hzOf(cuedPath.midiAt(Math.max(0, t))), at);
      }
      return run;
    };
    assert.equal(sing(0).results[0].score, 100, 'on cue and on the line');
    const late = sing(1500).results[0].score ?? -1;
    assert.ok(late > 40 && late < 80, `starting 1.5 seconds late scored ${late}`);
    // The clock alone ends it, even in silence.
    let quiet = runReducer(NO_RUN, { type: 'start', steps: [cued, cued] });
    quiet = runReducer(quiet, { type: 'listen', atMs: 0 });
    quiet = runReducer(quiet, { type: 'tick', atMs: COUNTDOWN_MS + cuedPath.totalMs + 50 });
    assert.equal(quiet.index, 1);
    assert.equal(quiet.results[0].score, 0);
  }

  // The sound of a slide really starts on one note and ends on the other.
  const sound = pathSound(stepPath(step)!, 12_000);
  assert.equal(sound.length, 42_000);
  const heard = trackPitch(sound, 12_000).points.filter((point) => point.hz !== null);
  const first = heard[2].hz ?? 0;
  const last = heard[heard.length - 3].hz ?? 0;
  assert.ok(Math.abs(centsBetween(first, midiToHz(60))) < 10, 'starts on C4');
  assert.ok(Math.abs(centsBetween(last, midiToHz(62))) < 10, 'ends on D4');
  const middle = heard.find((point) => point.atMs >= 1500)?.hz ?? 0;
  assert.ok(Math.abs(centsBetween(middle, midiToHz(61))) < 25, 'and passes through the middle');
  let peak = 0;
  for (const value of sound) peak = Math.max(peak, Math.abs(value));
  assert.ok(Math.abs(peak - 0.9) < 0.001);
}

// --- Slides are graded a little easier than separate notes (2026-12-09) ------

{
  assert.equal(COUNTDOWN_MS, 500, 'a countdown, where a step asks for one, lasts half a second');
  const glide = slideStep(60, 64);
  const run = phraseStep('Run', [{ midi: 60, ms: 1500 }, { midi: 64, ms: 2000 }]);
  assert.equal(pathToleranceCents(glide, stepPath(glide)!), GLIDE_TOLERANCE_CENTS);
  assert.equal(pathToleranceCents(run, stepPath(run)!), SLIDE_TOLERANCE_CENTS);
  assert.ok(GLIDE_TOLERANCE_CENTS > SLIDE_TOLERANCE_CENTS);
  /** Sing along a step, `offCents` sharp throughout, trailing it by `lagMs`. */
  const sing = (step: Step, offCents: number, lagMs: number) => {
    const path = stepPath(step)!;
    let r = runReducer(NO_RUN, { type: 'start', steps: [{ ...step, onCue: true }] });
    r = runReducer(r, { type: 'listen', atMs: 0 });
    for (let at = 50; r.phase === 'listening' && at < 20_000; at += 50) {
      r = hear(r, hzOf(path.midiAt(Math.max(0, at - lagMs)) + offCents / 100), at);
    }
    return r.results[0].score ?? -1;
  };
  // 60 cents sharp: still on the line for a glide, off it for separate notes.
  assert.equal(sing(glide, 60, 0), 100, 'a glide sung 60 cents sharp still counts');
  assert.ok(sing(run, 60, 0) < 20, 'a run of notes sung 60 cents sharp does not');
  // A third of a second behind a glide is how a voice follows one.
  assert.ok(sing(glide, 0, 330) >= 95, `a third of a second behind scored ${sing(glide, 0, 330)}`);
  // Well off is still well off.
  assert.ok(sing(glide, 100, 0) < 20, 'a semitone off is not on the line');
}

// --- Hit the Notes ----------------------------------------------------------

{
  const scaleNotes = MAJOR_SCALE.map((above) => 48 + above);
  const place = (midi: number) => scaleNotes.indexOf(midi);
  for (const level of ['easy', 'medium', 'hard'] as const) {
    const rule = HIT_LEVELS[level];
    let biggest = 0;
    let lowest = 99;
    let highest = -1;
    const firsts = new Set<number>();
    const tunesHeard = new Set<string>();
    const lengths = new Set<number>();
    let uneven = 0;
    let runs = 0;
    for (let seed = 1; seed <= 40; seed++) {
      // Seeds spread apart: the test generator's first draws barely change between neighbouring seeds.
      const set = hitSteps(48, level, seeded(seed * 7919));
      runs += set.length;
      assert.equal(set.length, HIT_RUNS);
      for (const each of set) {
        const notes = each.phrase!;
        assert.equal(each.onCue, undefined, 'starts when the voice is heard');
        assert.equal(each.countdownMs, undefined, 'no countdown');
        assert.equal(notes.length, rule.notes, `${level} runs have ${rule.notes} notes`);
        const places = notes.map((note) => place(note.midi));
        assert.ok(places.every((p) => p >= 0), 'every note is on the scale');
        assert.ok(
          notes.every((note) => note.ms >= rule.shortestMs && note.ms <= rule.longestMs && note.ms % 50 === 0),
          `${level} notes last ${rule.shortestMs} to ${rule.longestMs} ms`,
        );
        notes.forEach((note) => lengths.add(note.ms));
        if (new Set(notes.map((note) => note.ms)).size > 1) uneven++;
        assert.ok(Math.max(...places) - Math.min(...places) < rule.span, `${level} stays inside ${rule.span} notes`);
        let changes = 0;
        for (let i = 1; i < places.length; i++) {
          const jump = places[i] - places[i - 1];
          assert.ok(jump !== 0 && Math.abs(jump) <= rule.maxJump, `${level}: ${each.name}`);
          biggest = Math.max(biggest, Math.abs(jump));
          if (i > 1 && Math.sign(jump) !== Math.sign(places[i - 1] - places[i - 2])) changes++;
        }
        if (rule.turns !== Infinity) assert.equal(changes, rule.turns, `${level} turns ${rule.turns} times: ${each.name}`);
        lowest = Math.min(lowest, ...places);
        highest = Math.max(highest, ...places);
        firsts.add(places[0]);
        tunesHeard.add(places.join());
        // The last note is the longest, so the tune comes to rest.
        assert.equal(notes[notes.length - 1].ms, rule.longestMs, `${level} ends on a long note`);
        assert.equal(new Set(set.map((step) => step.phrase!.map((note) => note.midi).join())).size, HIT_RUNS, 'no tune twice in a set');
        // The whole run is the notes, one after another.
        const path = stepPath(each)!;
        assert.equal(path.totalMs, notes.reduce((sum, note) => sum + note.ms, 0));
        assert.equal(path.midiAt(notes[0].ms + notes[1].ms / 2), notes[1].midi);
      }
    }
    assert.equal(biggest, rule.maxJump, `${level} uses its biggest jump`);
    assert.equal(lowest, 0, `${level} reaches the bottom`);
    assert.equal(highest, 7, `${level} reaches the top`);
    assert.ok(firsts.size >= 2, `${level} runs start on more than one note`);
    assert.equal(tunesHeard.size, HIT_TUNES[level].length, `${level}: every tune comes up`);
    assert.ok(lengths.has(rule.shortestMs) && lengths.has(rule.longestMs), `${level} uses its whole range of lengths`);
    assert.ok(uneven > runs * 0.9, `${level}: nearly every run mixes note lengths (${uneven} of ${runs})`);
  }
  assert.notDeepEqual(
    hitSteps(48, 'medium', seeded(1)).map(stepLabel),
    hitSteps(48, 'medium', seeded(2)).map(stepLabel),
  );
  assert.equal(stepLabel(hitSteps(48, 'easy', seeded(1))[0]).split(' ').length, 4, 'named by its notes');

  // Singing the run from when you come in scores full marks; singing one note throughout does not.
  const run = hitSteps(48, 'medium', seeded(3))[0];
  const path = stepPath(run)!;
  const sing = (pitchAt: (t: number) => number) => {
    let state = runReducer(NO_RUN, { type: 'start', steps: [run] });
    state = runReducer(state, { type: 'listen', atMs: 0 });
    for (let at = 50; state.phase === 'listening' && at < 20_000; at += 50) {
      // Silent for the first 0.4 seconds, then in: the clock waits for the voice.
      state = hear(state, at < 400 ? null : hzOf(pitchAt(at - 400)), at);
    }
    return state.results[0];
  };
  const good = sing((t) => path.midiAt(t));
  assert.equal(good.score, 100);
  assert.ok(good.matched);
  const flat = sing(() => run.phrase![0].midi);
  assert.ok(!flat.matched && (flat.score ?? 100) < 50, `one note throughout scored ${flat.score}`);
}

// Every Hit the Notes tune is a complete phrase in the major key (Matthew, 2026-11-25).
{
  /** Chords of the key, as scale places: I, ii, IV, V, vi. A leap joins two notes of one of them. */
  const chords = [
    [0, 2, 4, 7],
    [1, 3, 5],
    [0, 3, 5, 7],
    [1, 4, 6],
    [0, 2, 5, 7],
  ];
  for (const level of ['easy', 'medium', 'hard'] as const) {
    const rule = HIT_LEVELS[level];
    const tunes = HIT_TUNES[level];
    assert.ok(tunes.length >= HIT_RUNS, `${level} has enough tunes for a set`);
    assert.equal(new Set(tunes).size, tunes.length, `${level} has no tune twice`);
    for (const tune of tunes) {
      const places = tunePlaces(tune);
      const last = places.length - 1;
      assert.ok(places.every((p) => Number.isInteger(p) && p >= 0 && p <= 7), `${tune}: every note is on the scale`);
      assert.equal(places.length, rule.notes, `${tune}: ${level} tunes have ${rule.notes} notes`);
      assert.ok(places[last] === 0 || places[last] === 7, `${tune}: ends on do`);
      assert.ok(Math.abs(places[last] - places[last - 1]) <= 2, `${tune}: arrives home by a step or a skip`);
      for (let i = 0; i < last; i++) {
        const move = places[i + 1] - places[i];
        // Ti leads up to do, or steps down to la in a falling line.
        if (places[i] === 6) assert.ok(places[i + 1] === 7 || places[i + 1] === 5, `${tune}: ti goes to do or la`);
        // Never the tritone between fa and ti.
        assert.ok(!(Math.min(places[i], places[i + 1]) === 3 && Math.max(places[i], places[i + 1]) === 6), `${tune}: no fa-ti leap`);
        if (Math.abs(move) >= 3) {
          assert.ok(chords.some((chord) => chord.includes(places[i]) && chord.includes(places[i + 1])), `${tune}: a leap joins two notes of one chord`);
          if (i + 1 < last) {
            const next = places[i + 2] - places[i + 1];
            assert.ok(Math.abs(next) === 1 || Math.sign(next) !== Math.sign(move), `${tune}: a leap is followed by a step or a turn`);
          }
        }
      }
    }
  }
}

// --- Volume match ----------------------------------------------------------

{
  assert.equal(loudnessShare(-40, -40, -20), 0);
  assert.equal(loudnessShare(-20, -40, -20), 1);
  assert.equal(loudnessShare(-30, -40, -20), 0.5);
  assert.equal(loudnessShare(-35, -40, -38), 0.5, 'a tiny range is widened to ten decibels');
  assert.ok(loudnessShare(-30, null, null) > 0 && loudnessShare(-30, null, null) < 1);

  const steps = volumeSteps();
  /** No countdown since 2026-12-10: listening starts straight away. */
  const C = 0;
  assert.ok(steps.every((step) => step.countdownMs === undefined), 'no countdown');
  assert.deepEqual(steps.map(stepLabel), ['As soft as you can', 'Loud, but comfortable', 'Soft', 'Loud', 'Medium', 'Very loud', 'Very soft']);
  assert.deepEqual(steps.map((step) => step.midi), [null, null, null, null, null, null, null], 'no tone plays: it starts listening straight away');

  const loud = (run: Run, db: number | null, atMs: number) =>
    runReducer(run, { type: 'pitch', hz: db === null ? null : 196, atMs, db: db ?? -80 });
  /** Sing at one loudness from `from` for `ms`. */
  const singAt = (run: Run, db: number | null, from: number, ms: number): Run => {
    let next = run;
    for (let at = from; at <= from + ms && next.phase === 'listening'; at += 100) next = loud(next, db, at);
    return next;
  };

  let run = runReducer(NO_RUN, { type: 'start', steps });
  // Soft: -42. Loud: -18. Then the singer's range is 24 decibels wide.
  run = runReducer(run, { type: 'listen', atMs: 0 });
  run = singAt(run, -42, 100 + C, 4000);
  assert.equal(run.index, 1);
  assert.equal(run.quietDb, -42);
  assert.ok(run.results[0].matched);
  run = runReducer(run, { type: 'listen', atMs: 10_000 });
  run = singAt(run, -18, 10_100 + C, 4000);
  assert.equal(run.loudDb, -18);
  assert.equal(run.quietDb, -42, 'the soft reading is kept for the rest of the run');

  // "Soft" is a quarter of the way up: -36. Singing there for two seconds matches it.
  run = runReducer(run, { type: 'listen', atMs: 20_000 });
  run = loud(run, -20, 20_100 + C); // far too loud at first
  assert.ok((run.loudness ?? 0) > 0.9);
  assert.equal(run.hold.heldMs, 0);
  run = singAt(run, -36, 20_200 + C, 2100);
  assert.equal(run.index, 3, 'held in range, so it moved on');
  assert.ok(run.results[2].matched);
  assert.equal(noteScore(run.results[2]), 100);

  // "Loud" is three quarters up: -24. Singing at -33, well short, misses.
  run = runReducer(run, { type: 'listen', atMs: 30_000 });
  run = singAt(run, -33, 30_100 + C, 6000);
  assert.equal(run.index, 4);
  assert.ok(!run.results[3].matched);
  const short = noteScore(run.results[3]);
  assert.ok(short > 5 && short < 40, `well short scored ${short}`);

  // "Medium": in range for one second, then silence. Partial credit.
  run = runReducer(run, { type: 'listen', atMs: 40_000 });
  run = singAt(run, -30, 40_100 + C, 1000);
  run = singAt(run, null, 41_200 + C, 5000);
  assert.ok(!run.results[4].matched);
  assert.equal(run.results[4].heldMs, 1000);
  assert.equal(noteScore(run.results[4]), 75, 'spot on, held half the time');

  // The edge of the range counts; just past it does not.
  const edge = 0.95 - VOLUME_TOLERANCE + 0.01; // "Very loud" is 0.95
  run = runReducer(run, { type: 'listen', atMs: 50_000 });
  run = singAt(run, -42 + 24 * edge, 50_100 + C, 2100);
  assert.ok(run.results[5].matched);
  run = runReducer(run, { type: 'listen', atMs: 60_000 });
  run = singAt(run, -42 + 24 * (0.05 + VOLUME_TOLERANCE + 0.03), 60_100 + C, 6000); // "Very soft" is 0.05
  assert.equal(run.phase, 'done');
  assert.ok(!run.results[6].matched);

  // The countdown, which the engine still supports for a step that asks for one: the yellow starts
  // full and empties in time, then listening. Singing during it does not count.
  {
    const C = COUNTDOWN_MS;
    let counting = runReducer(NO_RUN, {
      type: 'start',
      steps: steps.map((step) => ({ ...step, countdownMs: COUNTDOWN_MS })),
    });
    counting = runReducer(counting, { type: 'listen', atMs: 0 });
    assert.equal(countdownShare(counting), 1);
    counting = loud(counting, -42, 0.4 * C);
    assert.ok(Math.abs(countdownShare(counting) - 0.6) < 1e-9);
    assert.deepEqual(counting.levels, [], 'singing during the countdown is not counted');
    counting = runReducer(counting, { type: 'tick', atMs: 0.7 * C });
    assert.ok(Math.abs(countdownShare(counting) - 0.3) < 1e-9);
    counting = runReducer(counting, { type: 'tick', atMs: C });
    assert.equal(countdownShare(counting), 0);
    counting = loud(counting, -42, C + 100);
    assert.equal(counting.levels.length, 1, 'after the countdown it listens');
    assert.equal(counting.deadlineMs, C + 3500, 'the countdown does not eat into the listening time');
  }

  const card = summarize(run.results);
  assert.equal(card.attempted, 7);
  assert.equal(card.matched, 4);
  assert.equal(card.averageOffCents, null, 'loudness has no pitch to miss');

  // Silence while learning the range: nothing is learned, and the usual range stands in.
  let quiet = runReducer(NO_RUN, { type: 'start', steps });
  quiet = runReducer(quiet, { type: 'listen', atMs: 0 });
  quiet = runReducer(quiet, { type: 'tick', atMs: 4000 + C });
  assert.equal(quiet.index, 1);
  assert.equal(quiet.quietDb, null);
  assert.ok(!quiet.results[0].matched);
}

// --- Song mode -------------------------------------------------------------

{
  const song = AMAZING_GRACE;
  assert.equal(song.lines.length, 4);
  const names = (index: number) => song.lines[index].notes.map((note) => noteName(note.midi)).join(' ');
  assert.equal(names(0), 'D4 G4 B4 G4 B4 A4 G4 E4 D4');
  assert.equal(names(1), 'D4 G4 B4 G4 B4 A4 D5');
  assert.equal(names(2), 'B4 D5 B4 G4 D4 E4 G4 E4 D4');
  assert.equal(names(3), 'D4 G4 B4 G4 B4 A4 G4');
  // The tune uses only five notes. Each line is a pickup beat and then three bars of three:
  // twelve beats where the last note is cut short for the next pickup, ten where it is held.
  const used = new Set(song.lines.flatMap((each) => each.notes.map((note) => note.midi % 12)));
  assert.deepEqual([...used].sort((a, b) => a - b), [2, 4, 7, 9, 11]);
  for (const each of song.lines) {
    const beats = each.notes.reduce((sum, note) => sum + note.ms, 0) / 700;
    assert.ok([10, 12].includes(beats), `"${each.words}" is ${beats} beats`);
    for (const note of each.notes) {
      assert.ok(note.midi >= LOWEST_TONE && note.midi <= HIGHEST_TONE);
    }
  }

  const first = lineStep(song, 0);
  const path = stepPath(first)!;
  assert.equal(stepLabel(first), 'Line 1');
  assert.equal(path.totalMs, 12 * 700);
  assert.deepEqual(path.starts.slice(0, 4), [0, 700, 2100, 2450]);
  assert.equal(path.midiAt(0), 62);
  assert.equal(path.midiAt(699), 62);
  assert.equal(path.midiAt(700), 67, 'the second note starts on the beat');
  assert.equal(path.midiAt(2200), 71);
  assert.equal(path.midiAt(2500), 67);
  assert.equal(path.midiAt(99_999), 62, 'after the end, the last note');
  assert.equal(songSteps(song).length, 4);

  // The sound of the line, fed back through the melody mapper, is the line.
  const sound = pathSound(path, 12_000);
  const mapped = mapMelody(sound, 12_000, 'line 1').notes.map((note) => noteName(note.midi)).join(' ');
  assert.equal(mapped, names(0), 'the app plays the right tune');

  /** Sing a line: `pitchAt` gives the note number sung at each moment, or null. */
  const singLine = (index: number, pitchAt: (tMs: number) => number | null) => {
    const step = lineStep(song, index);
    let run = runReducer(NO_RUN, { type: 'start', steps: [step] });
    run = runReducer(run, { type: 'listen', atMs: 0 });
    for (let at = 500; run.phase === 'listening' && at < 30_000; at += 100) {
      const midi = pitchAt(at - 500);
      run = hear(run, midi === null ? null : hzOf(midi), at);
    }
    return run.results[0];
  };
  const perfect = singLine(0, (t) => path.midiAt(t));
  assert.equal(perfect.score, 100);
  assert.ok(isClean(perfect));
  const octaveDown = singLine(0, (t) => path.midiAt(t) - 12);
  assert.equal(octaveDown.score, 100, 'a low voice sings it an octave down');
  // A voice needs an instant to settle on each new note, so up to a fifth of a
  // second late on every note costs nothing.
  const settlingIn = singLine(0, (t) => path.midiAt(Math.max(0, t - 200)));
  assert.equal(settlingIn.score, 100, 'the first 0.2 seconds of a note forgive a late arrival');
  // Twice as far behind the beat loses the start of every note, but not the line.
  const dragging = singLine(0, (t) => path.midiAt(Math.max(0, t - 400)));
  assert.ok((dragging.score ?? 0) >= 70 && (dragging.score ?? 0) < 100, `dragging scored ${dragging.score}`);
  assert.ok(isClean(dragging));
  // The direction of the misses is kept: a quarter of a semitone flat all the way through.
  const flat = singLine(0, (t) => path.midiAt(t) - 0.25);
  assert.ok(Math.abs((flat.biasCents ?? 0) + 25) < 1, `flat by ${flat.biasCents}`);
  assert.ok(Math.abs(perfect.biasCents ?? 99) < 1);
  // One wrong note in nine is still clean. Droning on the first note is not.
  const oneWrong = singLine(0, (t) => (t >= 3500 && t < 4200 ? 72 : path.midiAt(t)));
  assert.ok(isClean(oneWrong) && (oneWrong.score ?? 0) < 100);
  const drone = singLine(0, () => 62);
  assert.ok(!isClean(drone), `droning scored ${drone.score}`);
  assert.ok(!isClean(singLine(0, () => null)));

  // The ball on the singer's turn. Sing line 1 with words: the voice breaks for
  // a fifth of a second at the start of every note, as consonants and breaths do.
  {
    const step = lineStep(song, 0);
    let run = runReducer(NO_RUN, { type: 'start', steps: [step] });
    run = runReducer(run, { type: 'listen', atMs: 0 });
    assert.equal(run.reading, null, 'no ball before the singer starts');
    let shown = 0;
    let readings = 0;
    for (let at = 500; run.phase === 'listening' && at < 30_000; at += 100) {
      const t = at - 500;
      const sinceNote = t - Math.max(...path.starts.filter((start) => start <= t));
      const gap = t > 0 && sinceNote < 200;
      run = hear(run, gap ? null : hzOf(path.midiAt(t) - 12), at);
      if (run.phase !== 'listening') break;
      readings++;
      if (run.reading !== null) shown++;
    }
    assert.equal(shown, readings, `the ball showed for ${shown} of ${readings} readings of a sung line`);
    assert.ok(isClean(run.results[0]), 'a line sung with words is still clean');

    // A real stop, longer than a consonant, takes the ball away.
    let quiet = runReducer(NO_RUN, { type: 'start', steps: [step] });
    quiet = runReducer(quiet, { type: 'listen', atMs: 0 });
    quiet = hear(quiet, hzOf(62), 100);
    assert.notEqual(quiet.reading, null, 'the ball appears at the first note heard');
    quiet = hear(quiet, null, 100 + VOICE_GAP_MS);
    assert.notEqual(quiet.reading, null, 'it stays through a short break');
    quiet = hear(quiet, null, 200 + VOICE_GAP_MS);
    assert.equal(quiet.reading, null, 'and goes when the voice really stops');
  }

  // Mastery: three clean passes a line.
  let passes = noPasses(song);
  assert.deepEqual(passes, [0, 0, 0, 0]);
  assert.equal(nextLine(passes), 0);
  passes = addPasses(passes, 0, [perfect]);
  passes = addPasses(passes, 0, [drone]);
  assert.deepEqual(passes, [1, 0, 0, 0], 'only a clean pass counts');
  passes = addPasses(passes, 0, [perfect, perfect, drone, perfect]); // the whole song at once
  assert.deepEqual(passes, [2, 1, 0, 1]);
  passes = addPasses(passes, 2, [perfect]);
  assert.deepEqual(passes, [2, 1, 1, 1], 'a single line counts for its own line');
  for (let i = 0; i < 5; i++) passes = addPasses(passes, 0, [perfect]);
  assert.equal(passes[0], PASSES_TO_MASTER, 'the count stops at mastered');
  assert.ok(lineMastered(passes, 0) && !lineMastered(passes, 1));
  assert.equal(nextLine(passes), 1);
  assert.ok(!songMastered(passes));
  for (let i = 0; i < 3; i++) passes = addPasses(passes, 0, [perfect, perfect, perfect, perfect]);
  assert.ok(songMastered(passes));
  assert.equal(nextLine(passes), null);
  assert.deepEqual(parsePasses(song, JSON.stringify(passes)), passes);
  assert.deepEqual(parsePasses(song, null), [0, 0, 0, 0]);
  assert.deepEqual(parsePasses(song, '"x"'), [0, 0, 0, 0]);
  assert.deepEqual(parsePasses(song, '[2,"x",99]'), [2, 0, 3, 0]);
}

// --- Start on voice, and kinder song grading (2026-12-10) -------------------

{
  // A slide from Slide mode waits for the voice: 1.2 seconds of silence first costs nothing.
  const slide = slideSteps(48, 'up', 'medium', seeded(5))[0];
  const slidePath = stepPath(slide)!;
  let r = runReducer(NO_RUN, { type: 'start', steps: [slide] });
  r = runReducer(r, { type: 'listen', atMs: 0 });
  for (let at = 50; r.phase === 'listening' && at < 20_000; at += 50) {
    r = hear(r, at < 1200 ? null : hzOf(slidePath.midiAt(at - 1200)), at);
  }
  assert.equal(r.results[0].score, 100, 'the clock starts when the voice does');
  // Silence the whole time still ends the step, after the wait.
  let quiet = runReducer(NO_RUN, { type: 'start', steps: [slide] });
  quiet = runReducer(quiet, { type: 'listen', atMs: 0 });
  quiet = runReducer(quiet, { type: 'tick', atMs: slide.listenMs + 10 });
  assert.equal(quiet.phase, 'done');
  assert.equal(quiet.results[0].score, 0);

  // A singer singing words: each note comes in 0.3 seconds late, the first 0.15 seconds of
  // each note is a consonant (silence), the pitch wanders 60 cents either way, and there is
  // a 0.4 second breath part way through.
  const line = lineStep(AMAZING_GRACE, 0);
  assert.equal(line.songLine, true);
  const plain: Step = { ...line, songLine: undefined };
  const words = (step: Step) => {
    const path = stepPath(step)!;
    let state = runReducer(NO_RUN, { type: 'start', steps: [step] });
    state = runReducer(state, { type: 'listen', atMs: 0 });
    for (let at = 50; state.phase === 'listening' && at < 30_000; at += 50) {
      const t = at - 50;
      const intoNote = Math.min(...path.starts.map((start) => (t >= start ? t - start : Infinity)));
      const silent = (intoNote < 150 && t > 0) || (t > 4100 && t < 4500);
      const wander = 60 * Math.sin(t / 170);
      state = hear(state, silent ? null : hzOf(path.midiAt(Math.max(0, t - 300)) + wander / 100), at);
    }
    return state.results[0].score ?? -1;
  };
  const kind = words(line);
  const strict = words(plain);
  assert.ok(strict < SONG_GRADING.cleanScore, `graded like a run of notes, a decent sung line scored ${strict}`);
  assert.ok(kind >= 90, `graded as a song line it scores ${kind}`);
  assert.ok(isClean({ step: line, matched: false, closestCents: null, sungMidi: null, heldMs: 0, score: 60 }));
  assert.ok(!isClean({ step: line, matched: false, closestCents: null, sungMidi: null, heldMs: 0, score: 59 }));
  // Still a test: a line sung a whole tone off, or not sung, is not clean.
  const off: Step = { ...line, phrase: line.phrase!.map((note) => ({ ...note, midi: note.midi + 2 })), midi: line.midi! + 2 };
  const offPath = stepPath(off)!;
  let wrong = runReducer(NO_RUN, { type: 'start', steps: [line] });
  wrong = runReducer(wrong, { type: 'listen', atMs: 0 });
  for (let at = 50; wrong.phase === 'listening' && at < 30_000; at += 50) wrong = hear(wrong, hzOf(offPath.midiAt(at - 50)), at);
  assert.ok((wrong.results[0].score ?? 100) < 25, `a whole tone off scored ${wrong.results[0].score}`);
  // A long silence mid-line still counts against the singer: only short breaks are let off.
  let gap = runReducer(NO_RUN, { type: 'start', steps: [line] });
  gap = runReducer(gap, { type: 'listen', atMs: 0 });
  const linePath = stepPath(line)!;
  for (let at = 50; gap.phase === 'listening' && at < 30_000; at += 50) {
    const t = at - 50;
    gap = hear(gap, t > 2000 && t < 6000 ? null : hzOf(linePath.midiAt(t)), at);
  }
  assert.ok((gap.results[0].score ?? 100) < 75, `four seconds of silence scored ${gap.results[0].score}`);
}

// --- Song mode: an octave lower (2026-12-09) --------------------------------

{
  assert.deepEqual(OCTAVES.map((each) => each.octave), [0, -1]);
  assert.equal(inOctave(AMAZING_GRACE, 0), AMAZING_GRACE);
  const low = inOctave(AMAZING_GRACE, -1);
  const notesOf = (song: typeof AMAZING_GRACE) => song.lines.flatMap((each) => each.notes);
  assert.equal(Math.min(...notesOf(low).map((note) => note.midi)), 50, 'lowest note D3');
  assert.equal(Math.max(...notesOf(low).map((note) => note.midi)), 62, 'highest note D4');
  notesOf(low).forEach((note, i) => {
    assert.equal(note.midi, notesOf(AMAZING_GRACE)[i].midi - 12);
    assert.equal(note.ms, notesOf(AMAZING_GRACE)[i].ms, 'same timing');
  });
  assert.deepEqual(low.lines.map((each) => each.words), AMAZING_GRACE.lines.map((each) => each.words));
  assert.equal(lineStep(low, 0).midi, lineStep(AMAZING_GRACE, 0).midi! - 12);
  assert.equal(parseOctave('-1'), -1);
  assert.equal(parseOctave(null), 0);
  assert.equal(parseOctave('banana'), 0);
}

// --- Quick practice --------------------------------------------------------

assert.deepEqual(MAJOR_SCALE, [0, 2, 4, 5, 7, 9, 11, 12]);
assert.deepEqual(
  scaleSteps(STARTS.tenor).map((step) => noteName(step.midi ?? 0)),
  ['C3', 'D3', 'E3', 'F3', 'G3', 'A3', 'B3', 'C4'],
);
assert.deepEqual(
  Object.entries(STARTS).map(([choice, start]) => `${choice} ${noteName(start)}`),
  ['bass C2', 'baritone G2', 'tenor C3', 'alto G3', 'mezzo C4', 'soprano G4'],
);
assert.deepEqual(SHIFTS.map((shift) => shift.by), [-6, -1, 0, 1, 6]);

{
  // Partial credit for a missed note: half for closeness, half for the hold.
  const step = noteStep(60);
  const missed = (closestCents: number | null, heldMs: number): StepResult => ({
    step,
    matched: false,
    closestCents,
    sungMidi: 60,
    heldMs,
  });
  assert.equal(noteScore({ ...missed(0, 2000), matched: true }), 100);
  assert.equal(noteScore(missed(null, 0)), 0);
  assert.equal(noteScore(missed(100, 0)), 0, 'a semitone off earns nothing');
  assert.equal(noteScore(missed(-250, 0)), 0);
  assert.equal(noteScore(missed(50, 0)), 25, 'half a semitone off, never in tune');
  assert.equal(noteScore(missed(-40, 0)), 30, 'flat counts the same as sharp');
  assert.equal(noteScore(missed(10, 1000)), 70, 'in tune for half the hold');
  assert.equal(noteScore(missed(0, 1990)), 99, 'a miss never reaches full marks');
  const letter = (scores: StepResult[]) => grade(summarize(scores));
  assert.equal(letter([{ ...missed(0, 2000), matched: true }]), 'A');
  assert.equal(letter([missed(10, 1000)]), 'C');
  assert.equal(letter([missed(20, 400)]), 'F');
  assert.deepEqual(
    (['A', 'B', 'C', 'D', 'F', null] as const).map(isPassing),
    [true, true, true, false, false, false],
    'a C or better passes',
  );
  assert.equal(summarize([missed(10, 1000), { ...missed(0, 2000), matched: true }]).score, 85);
}
for (const start of Object.values(STARTS)) {
  assert.ok(canStartOn(start));
  assert.ok(canShift(start, 0));
}
assert.ok(canStartOn(LOWEST_TONE) && canStartOn(HIGHEST_TONE - 12));
assert.ok(!canStartOn(LOWEST_TONE - 1) && !canStartOn(HIGHEST_TONE - 11));
assert.ok(!canShift(STARTS.baritone, -12), 'no going below the lowest tone');
assert.ok(canShift(STARTS.baritone, -6) && !canShift(LOWEST_TONE, -1));
assert.ok(!canShift(STARTS.bass, -1) && canShift(STARTS.bass, 1), 'bass is the lowest start there is');
assert.equal(noteName(STARTS.soprano + 12), 'G5');
assert.ok(canShift(STARTS.alto, 6) && !canShift(HIGHEST_TONE - 12, 1));
for (const shift of SHIFTS) assert.ok(shift.spoken.length > 0 && shift.label.split('\n').length <= 2);

// --- Progression -----------------------------------------------------------

{
  const result = (step: Step, matched: boolean, sungMidi: number | null, heldMs = 2000): StepResult => ({
    step,
    matched,
    closestCents: matched ? 3 : 60,
    sungMidi,
    heldMs,
  });
  const pass = (progress: Progress, id: string, sungAbove = 0): Progress => {
    const level = LEVELS.find((each) => each.id === id)!;
    const steps = levelSteps(progress, level);
    const results = steps.map((step) =>
      result(step, true, (step.midi ?? 50) + sungAbove, step.holdMs),
    );
    return applyResults(progress, level, results);
  };

  assert.equal(new Set(LEVELS.map((level) => level.id)).size, LEVELS.length, 'level ids are unique');
  assert.equal(nextLevel(NEW_PROGRESS)?.id, 'home');
  assert.ok(isOpen(NEW_PROGRESS, LEVELS[0]) && !isOpen(NEW_PROGRESS, LEVELS[1]));
  assert.deepEqual(parseProgress(null), NEW_PROGRESS);
  assert.deepEqual(parseProgress('not json'), NEW_PROGRESS);
  assert.deepEqual(parseProgress('{"home":"x","passed":["home","made-up"]}').passed, ['home']);

  // Every level's notes have a tone, for the lowest and highest usable home notes.
  assert.equal(usableHome(50), 50);
  assert.equal(usableHome(30), 54, 'a very low home note moves up by octaves');
  assert.equal(usableHome(80), 56, 'and a very high one moves down');
  assert.equal(usableHome(65), 65, 'a home note as high as F4 keeps its octave: the levels reach 19 above it');
  assert.equal(usableHome(66), 54);
  for (const home of [usableHome(0), usableHome(127), 50]) {
    for (const level of LEVELS) {
      const steps = level.steps(home);
      assert.ok(level.passMark >= 1 && level.passMark <= steps.length, `${level.id} pass mark`);
      for (const step of steps) {
        assert.ok(step.listenMs > step.holdMs, `${level.id} leaves time to find the note`);
        if (step.midi !== null) {
          assert.ok(step.midi >= LOWEST_TONE && step.midi <= HIGHEST_TONE, `${level.id} ${step.midi}`);
        }
      }
    }
  }

  // Level 1 sets the home note. A failed try changes nothing but the records.
  const homeLevel = LEVELS[0];
  const homeStep = homeLevel.steps(0)[0];
  const failed = applyResults(NEW_PROGRESS, homeLevel, [result(homeStep, false, null, 400)]);
  assert.equal(failed.home, null);
  assert.deepEqual(failed.passed, []);
  let progress = applyResults(NEW_PROGRESS, homeLevel, [result(homeStep, true, 50)]);
  assert.equal(progress.home, 50);
  assert.deepEqual(progress.passed, ['home']);
  assert.equal(nextLevel(progress)?.id, 'match');
  assert.deepEqual(levelSteps(progress, LEVELS[1]).map((step) => step.midi), [50, 50, 57]);
  assert.ok(isOpen(progress, LEVELS[1]) && !isOpen(progress, LEVELS[2]));

  // Since 2026-12-10 a level needs its pass mark AND a B or better. A C no longer passes.
  const three = LEVELS.find((level) => level.id === 'three-up')!;
  const threeSteps = levelSteps(progress, three);
  assert.equal(threeSteps.length, 5);
  const allBut = (misses: number, heldMs: number) =>
    threeSteps.map((step, i) => result(step, i >= misses, i >= misses ? 50 : null, i >= misses ? 2000 : heldMs));
  assert.ok(didPass(three, allBut(0, 0)), 'every note matched passes');
  assert.ok(!didPass(three, allBut(1, 2000)), 'one short of the pass mark fails, even with a B');
  const closeAll = threeSteps.map((step) => result(step, false, null, 2000));
  assert.equal(grade(summarize(closeAll)), 'C');
  assert.ok(!didPass(three, closeAll), 'a C alone no longer passes');
  // The pass mark met but the score under a B: a level with room to miss shows it.
  const octaveLevel = LEVELS.find((level) => level.id === 'octave')!;
  assert.equal(octaveLevel.passMark, 8, 'the whole octave, every note');
  const jumpsLevel = LEVELS.find((level) => level.id === 'jumps')!;
  const jumpSteps = levelSteps(progress, jumpsLevel);
  const oneMissedBadly = jumpSteps.map((step, i) => result(step, i > 0, i > 0 ? 50 : null, i > 0 ? 2000 : 0));
  assert.ok(didPass(jumpsLevel, oneMissedBadly), '7 of 8 with one note never heard is 87.5: a B');
  // The home level still needs a matched note, whatever the grade.
  assert.ok(!didPass(homeLevel, [result(homeStep, false, null, 1900)]));

  // Only the octave played counts in Progression: a note an octave down is a miss there, not elsewhere.
  {
    const high = levelSteps(progress, LEVELS.find((level) => level.id === 'upper-octave')!)[0];
    assert.equal(high.midi, 62, 'the octave above home starts an octave up');
    assert.equal(high.exactOctave, true);
    const singFor = (step: Step, midi: number) => {
      let r = runReducer(NO_RUN, { type: 'start', steps: [step] });
      r = runReducer(r, { type: 'listen', atMs: 0 });
      for (let at = 100; r.phase === 'listening'; at += 100) r = hear(r, hzOf(midi), at);
      return r.results[0];
    };
    assert.ok(singFor(high, 62).matched, 'in the octave played: matched');
    assert.ok(!singFor(high, 50).matched, 'an octave down: not matched in Progression');
    assert.ok(singFor({ ...high, exactOctave: undefined }, 50).matched, 'elsewhere an octave down still counts');
    const highLine = levelSteps(progress, LEVELS.find((level) => level.id === 'upper-lines')!)[0];
    const linePath = stepPath(highLine)!;
    const sungLine = (octaves: number) => {
      let r = runReducer(NO_RUN, { type: 'start', steps: [highLine] });
      r = runReducer(r, { type: 'listen', atMs: 0 });
      for (let at = 50; r.phase === 'listening' && at < 20_000; at += 50) {
        r = hear(r, hzOf(linePath.midiAt(at - 50) + 12 * octaves), at);
      }
      return r.results[0].score ?? -1;
    };
    assert.equal(sungLine(0), 100);
    assert.ok(sungLine(-1) < 10, `a high line sung an octave down scored ${sungLine(-1)}`);
  }

  // The course reaches an octave and a fifth above home, and the new top levels come last.
  assert.deepEqual(LEVELS.slice(-3).map((level) => level.id), ['upper-octave', 'upper-hold', 'upper-lines']);
  const reach = Math.max(...LEVELS.slice(1).flatMap((level) => level.steps(50).map((step) => (step.midi ?? 50) - 50)));
  assert.equal(reach, 19);
  progress = pass(progress, 'match');
  progress = pass(pass(progress, 'match'), 'three-up');
  assert.deepEqual(progress.passed, ['home', 'match', 'three-up']);

  const earned = (state: Progress) =>
    achievements(state).filter((each) => each.earned).map((each) => each.title);
  assert.deepEqual(earned(NEW_PROGRESS), []);
  assert.deepEqual(earned(progress), ['First note', 'On pitch']);
  progress = pass(pass(progress, 'five-up-back'), 'hold-5');
  assert.equal(progress.longestHoldMs, 5000);
  assert.ok(earned(progress).includes('Steady breath') && !earned(progress).includes('Long breath'));
  progress = pass(progress, 'octave');
  assert.equal(progress.highestSung, 62);
  assert.ok(earned(progress).includes('Full octave') && earned(progress).includes('Octave range'));
  // A singer who passed the old ten levels still has the five new ones to do, and
  // the first of them is what comes next. Nothing already passed is lost.
  for (const id of ['jumps', 'hold-10', 'reach-down', 'reach-up']) progress = pass(progress, id);
  assert.equal(progress.passed.length, 10);
  assert.equal(nextLevel(progress)?.id, 'near-home');
  const old = { ...NEW_PROGRESS, home: 50, passed: ['home', 'match', 'three-up'] };
  const levelOf = (id: string) => LEVELS.find((level) => level.id === id)!;
  assert.ok(isOpen(old, levelOf('three-up')), 'a passed level stays open behind a new one');
  assert.ok(isOpen(old, levelOf('five-up-back')) && !isOpen(old, levelOf('two-notes')));
  assert.ok(isOpen(progress, LEVELS.find((level) => level.id === 'near-home')!));
  for (const id of ['near-home', 'two-notes', 'patterns', 'slides', 'leaps']) progress = pass(progress, id);
  assert.equal(nextLevel(progress)?.id, 'upper-octave', 'the new top levels are still to do');
  for (const id of ['upper-octave', 'upper-hold', 'upper-lines']) progress = pass(progress, id);
  assert.equal(nextLevel(progress), null, 'every level can be passed');
  assert.equal(earned(progress).length, achievements(progress).length);
  assert.deepEqual(parseProgress(JSON.stringify(progress)), progress, 'progress survives saving');
}

// --- Sound files -----------------------------------------------------------

{
  const original = tone(220, 16_000, 1600, VOICE);
  const file = writeWav(original, 16_000);
  const back = readWav(file.buffer as ArrayBuffer);
  assert.equal(back.sampleRate, 16_000);
  assert.equal(back.samples.length, original.length);
  for (let i = 0; i < original.length; i += 97) {
    assert.ok(Math.abs(back.samples[i] - original[i]) < 1 / 16_000, 'a saved sound reads back the same');
  }
  assert.throws(() => readWav(new Uint8Array([1, 2, 3, 4]).buffer), /Not a WAV file/);

  // A stereo file in 32-bit floating point, with an extra block before the
  // sound, as recording apps write them. Left is 0.5 and right is -0.1.
  const stereo = new DataView(new ArrayBuffer(12 + 24 + 12 + 8 + 16));
  const put = (at: number, value: string) =>
    [...value].forEach((letter, i) => stereo.setUint8(at + i, letter.charCodeAt(0)));
  put(0, 'RIFF');
  put(8, 'WAVEfmt ');
  stereo.setUint32(16, 16, true);
  stereo.setUint16(20, 3, true); // floating point
  stereo.setUint16(22, 2, true); // two channels
  stereo.setUint32(24, 44_100, true);
  stereo.setUint16(34, 32, true);
  put(36, 'LIST');
  stereo.setUint32(40, 4, true);
  put(48, 'data');
  stereo.setUint32(52, 16, true);
  [0.5, -0.1, 0.5, -0.1].forEach((value, i) => stereo.setFloat32(56 + i * 4, value, true));
  const mixed = readWav(stereo.buffer);
  assert.equal(mixed.sampleRate, 44_100);
  assert.equal(mixed.samples.length, 2);
  assert.ok(Math.abs(mixed.samples[0] - 0.2) < 1e-6, 'stereo is mixed down to one channel');
}

// --- The app's voice (2026-12-09) -------------------------------------------

{
  // A soft sung "oh": no buzz on high notes, and low notes still carry above 300 Hz.
  const above300 = (midi: number) => {
    const hz = midiToHz(midi);
    let above = 0;
    let all = 0;
    overtoneGains(hz, 12_000).forEach((gain, k) => {
      all += gain * gain;
      if (hz * (k + 1) >= 300) above += gain * gain;
    });
    return above / all;
  };
  assert.ok(above300(36) > 0.6, `C2 has ${(100 * above300(36)).toFixed(0)}% of its sound above 300 Hz`);
  assert.ok(above300(48) > 0.6, `C3 has ${(100 * above300(48)).toFixed(0)}% of its sound above 300 Hz`);
  const high = overtoneGains(midiToHz(72), 12_000);
  assert.ok(high[3] < 0.3 * high[0], 'a high note is mostly itself, not buzz');
  for (let midi = 36; midi <= 84; midi++) {
    for (const hz of [midiToHz(midi)]) {
      overtoneGains(hz, 12_000).forEach((_, k) => assert.ok(hz * (k + 1) < 6000, 'nothing above what the file holds'));
    }
  }
  // Every shipped tone reads back as its own note.
  for (let midi = 36; midi <= 84; midi++) {
    const bytes = readFileSync(`assets/tones/${midi}.wav`);
    const { samples, sampleRate } = readWav(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const readings = trackPitch(samples, sampleRate).points.filter(
      (point) => point.hz !== null && point.atMs > 200 && point.atMs < 2600,
    );
    const mean = readings.reduce((sum, point) => sum + centsBetween(point.hz!, midiToHz(midi)), 0) / readings.length;
    assert.ok(readings.length > 50 && Math.abs(mean) < 10, `tone ${midi} reads ${mean.toFixed(1)} cents off`);
  }
}

// --- Melody map ------------------------------------------------------------

/**
 * A made-up sung phrase at phone quality. Each note can wobble like a
 * singer's vibrato. Between notes there is silence, or none at all.
 */
function sing(
  notes: { midi: number; startMs: number; endMs: number; vibratoCents?: number }[],
  totalMs: number,
  sampleRate: number,
): Float32Array {
  const out = new Float32Array(Math.round((totalMs / 1000) * sampleRate));
  const random = seeded(42);
  for (const note of notes) {
    const from = Math.round((note.startMs / 1000) * sampleRate);
    const to = Math.round((note.endMs / 1000) * sampleRate);
    const fade = Math.round(0.01 * sampleRate);
    let phase = 0;
    for (let i = from; i < to; i++) {
      const seconds = (i - from) / sampleRate;
      const wobble = (note.vibratoCents ?? 0) * Math.sin(2 * Math.PI * 5.5 * seconds);
      const hz = midiToHz(note.midi) * 2 ** (wobble / 1200);
      phase += (2 * Math.PI * hz) / sampleRate;
      let sample = 0;
      for (let k = 0; k < VOICE.length; k++) sample += VOICE[k] * Math.sin(phase * (k + 1));
      const edge = Math.min(1, (i - from) / fade, (to - i) / fade);
      out[i] = 0.2 * sample * edge;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] += 0.005 * (random() * 2 - 1);
  return out;
}

{
  const phrase = [
    { midi: 60, startMs: 200, endMs: 600 },
    { midi: 62, startMs: 600, endMs: 1000 }, // no gap: sung straight on from the last
    { midi: 64, startMs: 1100, endMs: 1900, vibratoCents: 45 }, // a long, wobbling note
    { midi: 67, startMs: 2300, endMs: 2600 },
    { midi: 67, startMs: 2750, endMs: 3050 }, // the same note sung twice
    { midi: 55, startMs: 3200, endMs: 3350 }, // a short low note
  ];
  const sung = sing(phrase, 3600, 48_000);
  const map = mapMelody(sung, 48_000, 'check');

  assert.equal(map.version, 1);
  assert.equal(map.durationMs, 3600);
  assert.deepEqual(
    map.notes.map((note: MelodyNote) => noteName(note.midi)),
    phrase.map((note) => noteName(note.midi)),
    'finds every note, in order, and nothing extra',
  );
  let worstMs = 0;
  map.notes.forEach((note: MelodyNote, i: number) => {
    worstMs = Math.max(
      worstMs,
      Math.abs(note.startMs - phrase[i].startMs),
      Math.abs(note.endMs - phrase[i].endMs),
    );
  });
  assert.ok(worstMs <= 70, `note edges are within 70 ms (worst was ${worstMs} ms)`);

  // Silence gives no notes. So does a click too short to be a note.
  assert.deepEqual(mapMelody(new Float32Array(48_000), 48_000, 'silence').notes, []);
  const blip = sing([{ midi: 60, startMs: 500, endMs: 530 }], 1000, 48_000);
  assert.deepEqual(mapMelody(blip, 48_000, 'blip').notes, []);

  // One wrong reading in a steady run is thrown away.
  const run = [220, 220, 440, 220, 220].map((hz, i) => ({ atMs: i * 32, hz }));
  assert.deepEqual(steady(run).map((point) => point.hz), [220, 220, 220, 220, 220]);

  // A one-step dropout does not split a note; a long silence does.
  const step = 32;
  const points = [220, 220, 220, null, 220, 220, 220, null, null, null, null, 220, 220, 220, 220].map(
    (hz, i) => ({ atMs: i * step, hz }),
  );
  const split = findNotes({ points, stepMs: step });
  assert.equal(split.length, 2);
  assert.equal(split[0].endMs - split[0].startMs, 7 * step);

  assert.ok(trackPitch(sung, 48_000).stepMs === 32);
}

{
  // The new Progression levels (2026-11-24): the order follows what makes singing harder.
  const ids = LEVELS.map((level) => level.id);
  assert.equal(LEVELS.length, 18);
  const before = (a: string, b: string) => assert.ok(ids.indexOf(a) < ids.indexOf(b), `${a} comes before ${b}`);
  before('match', 'near-home'); // one note at home, then one note away from home
  before('near-home', 'two-notes'); // one note, then two
  before('two-notes', 'patterns'); // two notes, then four
  before('patterns', 'slides'); // still notes, then a moving one
  before('jumps', 'leaps'); // jumps one at a time, then jumps inside a quick line
  before('leaps', 'upper-lines');
  before('reach-up', 'upper-octave'); // past the top of the octave, then living there
  assert.equal(ids[ids.length - 1], 'upper-lines', 'the hardest level is last');

  const steps = (id: string) => LEVELS.find((level) => level.id === id)!.steps(60);
  assert.deepEqual(steps('near-home').map((step) => step.midi), [62, 58, 64, 57, 67, 55]);
  // A run of notes is one step, its clock started by the voice, 0.8 seconds a note.
  const pairs = steps('two-notes');
  assert.deepEqual(pairs.map((step) => step.phrase!.map((note) => note.midi)), [[60, 64], [67, 60], [60, 69], [72, 67]]);
  assert.ok(pairs.every((step) => step.onCue === undefined && step.countdownMs === undefined));
  assert.ok(LEVELS.slice(1).every((level) => level.steps(60).every((step) => step.exactOctave === true)), 'only the played octave counts');
  assert.equal(stepLabel(pairs[0]), 'C4 E4');
  assert.equal(stepPath(pairs[0])!.totalMs, 1600);
  // Each rung asks for more notes, less time on each, or a wider spread.
  const shape = (id: string) => {
    const lines = steps(id).map((step) => step.phrase!);
    return {
      notes: lines[0].length,
      ms: lines[0][0].ms,
      spread: Math.max(...lines.flat().map((note) => note.midi)) - Math.min(...lines.flat().map((note) => note.midi)),
    };
  };
  assert.deepEqual(shape('two-notes'), { notes: 2, ms: 800, spread: 12 });
  assert.deepEqual(shape('patterns'), { notes: 4, ms: 600, spread: 12 });
  assert.deepEqual(shape('leaps'), { notes: 5, ms: 500, spread: 14 });
  assert.deepEqual(shape('upper-lines'), { notes: 5, ms: 500, spread: 19 });
  // The slides level: a fifth each way, then an octave.
  assert.deepEqual(steps('slides').map(stepLabel), ['C4 → G4', 'G4 → C4', 'C4 → C5', 'C5 → E4']);

  // Singing a pattern level through, on the notes, passes it.
  const patterns = LEVELS.find((level) => level.id === 'patterns')!;
  let run = runReducer(NO_RUN, { type: 'start', steps: patterns.steps(60) });
  let at = 0;
  while (run.phase !== 'done') {
    run = runReducer(run, { type: 'listen', atMs: at });
    const path = stepPath(run.steps[run.index])!;
    const from = at + 300; // comes in 0.3 seconds after the tone, and the clock starts then
    const index = run.index;
    for (let t = 0; run.phase === 'listening' && run.index === index; t += 50) {
      run = hear(run, hzOf(path.midiAt(t)), from + t);
      at = from + t;
    }
    at += 1000;
  }
  assert.equal(run.results.length, 4);
  assert.ok(run.results.every((result) => result.score === 100), 'a clean pattern scores 100');
  assert.ok(didPass(patterns, run.results));
}

{
  // The start for "Your voice": the octave from five keys under the home note.
  assert.equal(voiceStart(50), 45);
  assert.ok(canStartOn(voiceStart(usableHome(0))) && canStartOn(voiceStart(usableHome(127))));
  assert.equal(voiceStart(38), 45, 'too low moves up an octave');
  assert.equal(voiceStart(80), 63, 'too high moves down an octave');
}

{
  // The coach's line: one thing to try next.
  const note = (midi: number, matched: boolean, cents: number | null, heldMs = 0): StepResult => ({
    step: noteStep(midi),
    matched,
    closestCents: cents,
    sungMidi: cents === null ? null : midi,
    heldMs: matched ? 2000 : heldMs,
  });
  assert.equal(advice([]), null);
  assert.equal(advice(volumeSteps().map((step) => ({ step, matched: true, closestCents: null, sungMidi: null, heldMs: 0, score: 100 }))), null, 'nothing to say about loudness');
  assert.match(advice([note(60, false, null), note(62, false, null)])!, /did not hear/);
  assert.match(advice([60, 62, 64, 65].map((midi) => note(midi, true, 3)))!, /harder/);
  // Low notes matched, high notes missed.
  assert.match(
    advice([note(60, true, 2), note(62, true, 2), note(69, false, -70), note(71, false, -80)])!,
    /high notes/,
  );
  assert.match(
    advice([note(60, false, 70), note(62, false, 80), note(69, true, 2), note(71, true, 2)])!,
    /low notes/,
  );
  // Evenly flat, or evenly sharp, across the set.
  assert.match(advice([60, 62, 64, 65].map((midi) => note(midi, false, -40, 500)))!, /flat, about 40 cents/);
  assert.match(advice([60, 62, 64, 65].map((midi) => note(midi, false, 35, 500)))!, /sharp, about 35 cents/);
  // On the notes but not held.
  assert.match(advice([60, 62, 64, 65].map((midi) => note(midi, false, 5, 900)))!, /let them go/);
  // A run of notes carries its own lean.
  const line: StepResult = {
    step: hitSteps(48, 'easy', seeded(1))[0],
    matched: false,
    closestCents: 45,
    sungMidi: 48,
    heldMs: 0,
    score: 55,
    biasCents: -45,
  };
  assert.match(advice([line, line])!, /flat, about 45 cents/);
  // Finding the home note has no note to be off from.
  assert.equal(advice([{ step: LEVELS[0].steps(0)[0], matched: true, closestCents: 0, sungMidi: 50, heldMs: 2000 }]), null);
}

{
  // Today's practice: the self-adjusting difficulty.
  assert.equal(nextDifficulty('easy', 90), 'medium');
  assert.equal(nextDifficulty('medium', 95), 'hard');
  assert.equal(nextDifficulty('hard', 100), 'hard');
  assert.equal(nextDifficulty('medium', 89), 'medium', 'passing but not perfect stays put');
  assert.equal(nextDifficulty('medium', 70), 'medium');
  assert.equal(nextDifficulty('medium', 69), 'easy');
  assert.equal(nextDifficulty('easy', 10), 'easy');
  assert.equal(nextDifficulty('hard', null), 'hard');

  // Days are counted in the phone's own time.
  assert.equal(dayKey(new Date(2026, 10, 24, 23, 59)), '2026-11-24');
  assert.equal(dayKey(new Date(2026, 0, 5, 0, 1)), '2026-01-05');

  // The streak: one a day, kept through today, lost after a missed day.
  assert.equal(streakNow(NEW_DAILY, '2026-11-24'), 0);
  const one = finishDay(NEW_DAILY, '2026-11-24', { hits: 95, slide: 60 }, 80);
  assert.ok(one.firstToday && !one.newBest, 'a first session is not a "new best"');
  assert.equal(one.daily.streak, 1);
  assert.equal(one.daily.best, 80);
  assert.deepEqual(one.daily.levels, { hits: 'medium', slide: 'easy' });
  assert.deepEqual(one.moved, [{ part: 'hits', to: 'medium', up: true }]);
  assert.ok(doneToday(one.daily, '2026-11-24') && !doneToday(one.daily, '2026-11-25'));
  // A second session the same day counts as a session, not as a day.
  const again = finishDay(one.daily, '2026-11-24', { hits: 50, slide: 75 }, 85);
  assert.ok(!again.firstToday && again.newBest);
  assert.equal(again.daily.streak, 1);
  assert.equal(again.daily.sessions, 2);
  assert.deepEqual(again.moved, [{ part: 'hits', to: 'easy', up: false }]);
  // The next day extends it, across a month end and a clock change.
  const two = finishDay(again.daily, '2026-11-25', { hits: null, slide: null }, null);
  assert.equal(two.daily.streak, 2);
  assert.equal(two.daily.best, 85, 'no score leaves the best alone');
  assert.equal(finishDay({ ...NEW_DAILY, lastDay: '2026-10-31', streak: 4 }, '2026-11-01', { hits: 80, slide: 80 }, 80).daily.streak, 5);
  assert.equal(streakNow({ ...NEW_DAILY, lastDay: '2026-03-07', streak: 3 }, '2026-03-08'), 3);
  assert.equal(streakNow(two.daily, '2026-11-26'), 2, 'still alive the day after');
  assert.equal(streakNow(two.daily, '2026-11-27'), 0, 'gone once a whole day is missed');
  const restart = finishDay(two.daily, '2026-11-28', { hits: 80, slide: 80 }, 70);
  assert.equal(restart.daily.streak, 1);
  assert.equal(restart.daily.longest, 2, 'the longest streak is kept');

  // The session: four parts around the home note, drawn fresh each day.
  const sets = dailySets(50, { ...NEW_DAILY, levels: { hits: 'medium', slide: 'hard' } }, seeded(4));
  assert.deepEqual(sets.map((set) => set.part), ['warm', 'hits', 'slide', 'hold']);
  assert.deepEqual(sets[0].steps.map((step) => step.midi), [50, 52, 54, 52, 50]);
  assert.equal(sets[1].steps.length, DAILY_RUNS);
  assert.ok(sets[1].steps.every((step) => step.phrase!.length === HIT_LEVELS.medium.notes));
  assert.equal(sets[2].steps.length, DAILY_SLIDES);
  assert.ok(sets[2].steps.every((step) => step.slide !== undefined));
  assert.deepEqual(sets[3].steps.map((step) => [step.midi, step.holdMs]), [[50, 5000]]);
  assert.equal(sets[1].title, 'Hit the notes, medium');
  assert.notDeepEqual(
    dailySets(50, NEW_DAILY, seeded(1))[1].steps.map(stepLabel),
    dailySets(50, NEW_DAILY, seeded(2))[1].steps.map(stepLabel),
    'two days are not the same',
  );
  // Every note has a tone, for the lowest and highest home notes.
  for (const home of [usableHome(0), usableHome(127)]) {
    for (const set of dailySets(home, NEW_DAILY, seeded(9))) {
      for (const step of set.steps) {
        const path = stepPath(step);
        const lowest = path === null ? step.midi! : path.lowest;
        const highest = path === null ? step.midi! : path.highest;
        assert.ok(lowest >= LOWEST_TONE && highest <= HIGHEST_TONE, `${set.part} from ${home}`);
      }
    }
  }
  // The long note grows with the longest streak, to 10 seconds at most.
  assert.equal(holdSeconds(NEW_DAILY), 5);
  assert.equal(holdSeconds({ ...NEW_DAILY, longest: 6 }), 7);
  assert.equal(holdSeconds({ ...NEW_DAILY, longest: 99 }), 10);

  // The saved record is read back, tolerating anything missing or malformed.
  assert.deepEqual(parseDaily(null), NEW_DAILY);
  assert.deepEqual(parseDaily('not json'), NEW_DAILY);
  assert.deepEqual(parseDaily('null'), NEW_DAILY);
  assert.deepEqual(parseDaily(JSON.stringify(restart.daily)), restart.daily);
  assert.deepEqual(parseDaily('{"lastDay":"yesterday","streak":9,"levels":{"hits":"extreme"}}'), NEW_DAILY);
}

{
  // Finding the top easy note (2026-12-22): only a note held for a second counts.
  /** Sing one try: `pitch` gives the note at a moment, or null for silence. */
  const tryIt = (pitch: (ms: number) => number | null) => {
    let r = runReducer(NO_RUN, { type: 'start', steps: reachSteps(50).slice(0, 1) });
    r = runReducer(r, { type: 'listen', atMs: 0 });
    let at = 0;
    for (; r.phase === 'listening'; at += 100) {
      const midi = pitch(at);
      r = hear(r, midi === null ? null : hzOf(midi), at);
    }
    return { ...r.results[0], endedMs: at };
  };
  // Up from home over 4 seconds, hold G4 for 2 with a wobble, stop.
  const slideAndHold = (from: number, to: number) => (ms: number) =>
    ms < 4000 ? from + ((to - from) * ms) / 4000 : ms < 6000 ? to + 0.4 * Math.sin(ms / 30) : null;
  const good = tryIt(slideAndHold(50, 67));
  assert.equal(good.sungMidi, 67);
  assert.ok(good.matched && good.endedMs < 8500, `ends soon after the voice stops (${good.endedMs})`);
  // A slide straight through with a squeak at the top holds nothing.
  assert.equal(tryIt((ms) => (ms < 2000 ? 50 + ms / 100 : ms < 2300 ? 80 : null)).sungMidi, null);
  // One wrong reading an octave up does not count, and a held start note is beaten by a higher one.
  assert.equal(tryIt((ms) => (ms === 5000 ? 79 : slideAndHold(50, 67)(ms - 1500) ?? (ms < 1500 ? 50 : null))).sungMidi, 67);
  assert.equal(tryIt(() => null).matched, false, 'silence finds nothing');
  // The answer is the lower of two tries, and needs both.
  const found = (a: number | null, b: number | null) =>
    foundTop([a, b].map((midi) => ({ ...good, matched: midi !== null, sungMidi: midi })), 50);
  assert.equal(found(67, 71), 67);
  assert.equal(found(67, null), null);
  assert.equal(found(50, 67), null, 'home itself is not a top note');
  assert.equal(foundTop([], 50), null);
}

{
  // Nothing goes above the ceiling, for any home and top note, and no level falls below the course.
  const highest = (step: Step) => stepPath(step)?.highest ?? step.midi ?? 0;
  const lowest = (step: Step) => stepPath(step)?.lowest ?? step.midi ?? 0;
  for (const level of LEVELS) {
    assert.equal(level.high === true, levelSpan(level).highest > 12 || level.id === 'upper-hold', `${level.id} high`);
  }
  for (const home of [43, 50, 57, 65]) {
    const before: Progress = { ...NEW_PROGRESS, home, passed: ['home'] };
    for (const level of LEVELS) assert.equal(levelShift(before, level), 0, 'not measured: nothing moves');
    for (let top = home + 1; top <= home + 30; top++) {
      const progress = { ...before, top };
      for (const level of LEVELS.slice(1)) {
        if (outOfReach(progress, level)) {
          assert.ok(!isOpen({ ...progress, passed: LEVELS.map((each) => each.id) }, level));
          continue;
        }
        for (const step of levelSteps(progress, level)) {
          assert.ok(highest(step) <= ceiling(progress)!, `${level.id} home ${home} top ${top}`);
          assert.ok(lowest(step) >= home - 7, `${level.id} home ${home} top ${top} low`);
        }
      }
    }
    // With room to spare, the course is as written.
    const free = { ...before, top: home + 21 };
    assert.ok(LEVELS.every((level) => levelShift(free, level) === 0));
    assert.ok(levelShift({ ...before, top: home + 20 }, LEVELS[17]) === 1);
  }
  // A level too high for a voice does not hold up the ones after it.
  const low: Progress = { ...NEW_PROGRESS, home: 50, top: 60, passed: LEVELS.slice(0, 9).map((level) => level.id) };
  const jumps = LEVELS.find((level) => level.id === 'jumps')!;
  assert.ok(outOfReach(low, jumps) && !isOpen(low, jumps));
  assert.equal(nextLevel(low)?.id, 'slides');
  assert.ok(isOpen(low, LEVELS.find((level) => level.id === 'slides')!));
  assert.ok(!isOpen(low, LEVELS.find((level) => level.id === 'hold-10')!), 'but skips no more than that');
  // After a high level goes badly, the one offered is open and lower.
  const all: Progress = { ...NEW_PROGRESS, home: 50, passed: LEVELS.map((level) => level.id) };
  for (const top of [62, 66, 71]) {
    for (const level of LEVELS.filter((each) => each.high)) {
      const progress = { ...all, top };
      if (outOfReach(progress, level)) continue;
      const lower = easierLevel(progress, level)!;
      const height = (each: (typeof LEVELS)[number]) => Math.max(...levelSteps(progress, each).map(highest));
      assert.ok(isOpen(progress, lower) && height(lower) < height(level), `${level.id} offers ${lower.id}`);
    }
  }
  // Singing a level keeps the top note, and it survives being saved. An older save has none.
  const kept = applyResults({ ...all, top: 66 }, LEVELS[1], []);
  assert.equal(kept.top, 66);
  assert.equal(parseProgress(JSON.stringify(kept)).top, 66);
  assert.equal(parseProgress('{"home":50,"passed":["home"]}').top, null);
}

{
  // The check-up: the same test every time, inside one octave, about two minutes.
  const steps = checkupSteps(50);
  assert.deepEqual(steps, checkupSteps(50));
  assert.deepEqual(steps.map((step) => step.phrase!.length), [1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4]);
  const inKey = new Set([-5, -3, -1, 0, 2, 4, 6, 7]);
  assert.ok(steps.every((step) => step.phrase!.every((note) => inKey.has(note.midi - 50))));
  const playedMs = steps.reduce((sum, step) => sum + stepPath(step)!.totalMs, 0);
  const wholeMs = playedMs * 2 + steps.length * 1500; // heard, sung, and time to come in
  assert.ok(wholeMs > 60_000 && wholeMs < 130_000, `about two minutes (${wholeMs})`);

  /** Sing the whole test `cents` off every note. Null for silence. */
  const singAll = (cents: number | null) => {
    let run = runReducer(NO_RUN, { type: 'start', steps });
    let at = 0;
    while (run.phase !== 'done') {
      run = runReducer(run, { type: 'listen', atMs: at });
      const path = stepPath(run.steps[run.index])!;
      const index = run.index;
      const from = at + 300;
      for (let t = 0; run.phase === 'listening' && run.index === index; t += 50) {
        run = hear(run, cents === null ? null : hzOf(path.midiAt(t) + cents / 100), from + t);
        at = from + t;
      }
      at += 1000;
    }
    return scoreCheckup(run.results, '2026-12-23');
  };
  assert.deepEqual(singAll(0), { day: '2026-12-23', score: 100, one: 100, two: 100, four: 100 });
  assert.equal(singAll(45)!.score, 100, 'within half a semitone is right');
  assert.ok(singAll(60)!.score < 10, 'outside it is not');
  assert.equal(singAll(null), null, 'silence is not a score of nothing');
  assert.equal(scoreCheckup([], '2026-12-23'), null);

  // Every four weeks, over a new year and a clock change.
  const taken = (day: string, score: number) => ({ day, score, one: score, two: score, four: score });
  assert.equal(CHECKUP_DAYS, 28);
  assert.ok(checkupDue(NEW_CHECKUPS, '2026-12-23'));
  let log = addCheckup(NEW_CHECKUPS, 50, taken('2026-12-23', 60));
  assert.equal(nextCheckupDay(log), '2027-01-20');
  assert.ok(!checkupDue(log, '2027-01-19') && checkupDue(log, '2027-01-20') && checkupDue(log, '2027-03-01'));
  assert.equal(nextCheckupDay(addCheckup(NEW_CHECKUPS, 50, taken('2027-03-01', 60))), '2027-03-29');
  assert.equal(shortDay('2027-01-20'), 'Jan 20');
  // The same day again takes the first one's place. The base note never moves.
  log = addCheckup(log, 50, taken('2026-12-23', 64));
  assert.deepEqual(log.results.map((each) => each.score), [64]);
  assert.equal(checkupBase(log, 57, 80), 50);
  assert.equal(checkupBase(NEW_CHECKUPS, 57, null), 57);
  assert.equal(checkupBase(NEW_CHECKUPS, 50, 57), 48, 'kept under the top easy note');
  assert.match(checkupLine(log)!, /starting point/);
  log = addCheckup(log, 50, taken('2027-01-20', 65));
  assert.match(checkupLine(log)!, /^Up 1 point since .*third/);
  log = addCheckup(log, 50, taken('2027-02-17', 60));
  assert.equal(checkupLine(log), 'Down 4 points since your first check-up.');
  assert.deepEqual(parseCheckups(JSON.stringify(log)), log);
  for (const bad of [null, 'null', 'not json', '{"base":50}', '{"base":50,"results":[{"day":"x"}]}']) {
    assert.deepEqual(parseCheckups(bad), NEW_CHECKUPS);
  }
}

console.log(
  `All checks passed. 49 notes, C2 to C6, four kinds of tone each. ` +
    `Worst reading: ${worst.cents.toFixed(1)} cents off on ${worst.note} (${worst.kind}).`,
);
