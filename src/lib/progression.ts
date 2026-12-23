/**
 * Progression: guided practice from the very first note.
 *
 * Level 1 finds the singer's home note: whatever note they sing when asked
 * for a comfortable one. Every later level is built from that note, so the
 * course fits a low voice and a high voice equally.
 *
 * Each level trains one thing and has a pass mark. Passing a level opens the
 * next. Achievements are worked out from the saved progress, never stored.
 *
 * The order runs easy to hard by what studies of singing accuracy measured
 * (2026-11-24), not by guesswork:
 *
 *   1. How many different notes. One note is easiest, then two, then a
 *      pattern of four (Demorest and Pfordresher 2015: students, about half
 *      of them self-described poor singers, sang 74% of single notes within
 *      half a semitone, 60% of two-note sequences and 46% of four-note
 *      patterns).
 *   2. How far from the comfortable note. Weaker singers drift back toward
 *      it: flat above it, sharp below it (Pfordresher and Brown 2007).
 *   3. How big the jumps are. Singers shrink jumps, by about 12% for good
 *      singers and 31% for weak ones, so a bigger jump lands further off
 *      (the same study).
 *   4. Gliding. A moving pitch is followed less exactly than a steady one
 *      (Dai and Dixon 2016).
 *
 * Which way a line turns matters little: both groups got the direction
 * right 92% of the time. So no level is built around direction alone.
 *
 * The high levels stop below the singer's own top easy note (2026-12-22).
 * No study found says that singing in the octave above home widens a range,
 * or how much of it is safe, so the app measures what is easy first and asks
 * for nothing above it. See `Progress.top` and `levelShift`.
 *
 * Pure logic. No screen, microphone or storage code.
 */
import {
  HIGHEST_TONE,
  LOWEST_TONE,
  noteStep,
  phraseStep,
  slideStep,
  stepPath,
  type Step,
  type StepResult,
} from './exercise.ts';
import { noteName } from './notes.ts';
import { MAJOR_SCALE } from './quick.ts';
import { summarize } from './report.ts';

export type Progress = {
  /** The singer's comfortable note, found in level 1. Null until then. */
  home: number | null;
  /** Ids of levels passed. */
  passed: string[];
  /** The longest any note has been held in tune, in any level. */
  longestHoldMs: number;
  /** The lowest and highest notes ever matched, in the octave really sung. */
  lowestSung: number | null;
  highestSung: number | null;
  /** The highest note that still feels easy, measured before the first high level. Null until then. */
  top: number | null;
};

export const NEW_PROGRESS: Progress = {
  home: null,
  passed: [],
  longestHoldMs: 0,
  lowestSung: null,
  highestSung: null,
  top: null,
};

export type Level = {
  id: string;
  title: string;
  /** What to do, in one line. */
  task: string;
  /** What it trains, in one line. */
  trains: string;
  /** The steps, built around the home note. */
  steps: (home: number) => Step[];
  /** Matched steps needed to pass. */
  passMark: number;
  /**
   * A high level (2026-12-22): it needs the top easy note measured first,
   * and opens with a word about strain.
   */
  high?: boolean;
};

/**
 * Every Progression step counts only in the octave it is played in (since
 * 2026-12-10, Matthew: "a lot harder to beat ... pushing into the octave
 * above your comfort"). Elsewhere in the app any octave counts.
 */
const exact = (step: Step): Step => ({ ...step, exactOctave: true });
const notes = (home: number, above: number[]) => above.map((by) => exact(noteStep(home + by)));
/** A run of notes sung in one go, each lasting `ms`. Its clock starts when the voice is heard. */
const line = (home: number, above: number[], ms: number): Step => {
  const sung = above.map((by) => ({ midi: home + by, ms }));
  const name = sung.map((note) => noteName(note.midi)).join(' ');
  return exact(phraseStep(name, sung));
};
/** A slide between two notes. Its clock starts when the voice is heard. */
const slide = (home: number, from: number, to: number): Step => exact(slideStep(home + from, home + to));
/** One note held in tune for a while, `above` the home note. */
const longHold = (home: number, above: number, seconds: number): Step[] => [
  exact({ midi: home + above, holdMs: seconds * 1000, listenMs: seconds * 1000 + 4000 }),
];

/** How far above the home note the levels reach: an octave and a fifth. */
export const HIGHEST_ABOVE_HOME = 19;
/** How far below it they reach. */
export const LOWEST_BELOW_HOME = 7;

/**
 * The levels, made a lot harder on 2026-12-10: more notes, wider jumps,
 * quicker lines, long holds above home, three new levels in the octave above
 * home, the played octave only, and a higher bar to pass (see didPass).
 */
export const LEVELS: Level[] = [
  {
    id: 'home',
    title: 'Find your home note',
    task: 'Sing "ah" on any note that feels easy, and keep it steady for 2 seconds.',
    trains: 'Nothing yet. It tells the app where your voice sits, and every level after is built on it.',
    steps: () => [{ midi: null, holdMs: 2000, listenMs: 8000 }],
    passMark: 1,
  },
  {
    id: 'match',
    title: 'Match your home note',
    task: 'Hear your home note, then sing it back, twice, then the note a fifth above it.',
    trains: 'Pitch matching: hearing a note and landing on it, in the octave it is played.',
    steps: (home) => notes(home, [0, 0, 7]),
    passMark: 3,
  },
  {
    id: 'near-home',
    title: 'Notes near home',
    task: 'Six single notes, each further above or below your home note.',
    trains: 'Matching one note at a time away from your easiest pitch. Voices pull back toward home.',
    steps: (home) => notes(home, [2, -2, 4, -3, 7, -5]),
    passMark: 5,
  },
  {
    id: 'two-notes',
    title: 'Two notes in a row',
    task: 'Hear two notes, then sing both in one breath, under a second each.',
    trains: 'Moving from one note to the next in time. Two notes are harder than one.',
    steps: (home) => [
      line(home, [0, 4], 800),
      line(home, [7, 0], 800),
      line(home, [0, 9], 800),
      line(home, [12, 7], 800),
    ],
    passMark: 3,
  },
  {
    id: 'three-up',
    title: 'Steps up',
    task: 'Five notes, each a step higher than the last.',
    trains: 'Moving between neighboring notes without drifting.',
    steps: (home) => notes(home, [0, 2, 4, 5, 7]),
    passMark: 5,
  },
  {
    id: 'five-up-back',
    title: 'Five up and back',
    task: 'Five notes up, then back down to where you started.',
    trains: 'Coming back down in tune, and ending on the note you started from.',
    steps: (home) => notes(home, [0, 2, 4, 5, 7, 5, 4, 2, 0]),
    passMark: 9,
  },
  {
    id: 'hold-5',
    title: 'Hold for 5 seconds',
    task: 'Sing the note a fifth above home and hold it in tune for 5 seconds.',
    trains: 'Breath control: a steady stream of air keeps the pitch from sagging.',
    steps: (home) => longHold(home, 7, 5),
    passMark: 1,
  },
  {
    id: 'patterns',
    title: 'Four-note patterns',
    task: 'Hear four quick notes, then sing all four in one go.',
    trains: 'Carrying a short tune in your head. Four different notes are the hardest thing to copy.',
    steps: (home) => [
      line(home, [0, 4, 2, 7], 600),
      line(home, [7, 4, 5, 2], 600),
      line(home, [0, 7, 4, 12], 600),
      line(home, [12, 7, 9, 4], 600),
    ],
    passMark: 3,
  },
  {
    id: 'octave',
    title: 'A full octave',
    task: 'Eight notes up a major scale: do re mi fa sol la ti do.',
    trains: 'Range. The top note is twice the pitch of the bottom one.',
    steps: (home) => notes(home, MAJOR_SCALE),
    passMark: 8,
  },
  {
    id: 'jumps',
    title: 'Jumps',
    task: 'Leap from your home note to a higher one and back, further each time.',
    trains: 'Intervals: landing on a distant note without sliding up to it.',
    steps: (home) => notes(home, [0, 7, 0, 12, 0, 14, 2, 16]),
    passMark: 7,
    high: true,
  },
  {
    id: 'slides',
    title: 'Slides',
    task: 'Glide smoothly between notes, up to an octave at a time.',
    trains: 'Steering your pitch while it moves, which is harder than landing on a still note.',
    steps: (home) => [slide(home, 0, 7), slide(home, 7, 0), slide(home, 0, 12), slide(home, 12, 4)],
    passMark: 4,
  },
  {
    id: 'hold-10',
    title: 'Hold for 10 seconds',
    task: 'Sing the note a fifth above home and hold it in tune for 10 seconds.',
    trains: 'Breath control over a whole phrase of a song.',
    steps: (home) => longHold(home, 7, 10),
    passMark: 1,
  },
  {
    id: 'reach-down',
    title: 'Reach down',
    task: 'Five notes going down from your home note.',
    trains: 'The bottom of your range.',
    steps: (home) => notes(home, [0, -1, -3, -5, -7]),
    passMark: 5,
  },
  {
    id: 'reach-up',
    title: 'Reach up',
    task: 'Six notes climbing past the top of your octave.',
    trains: 'The top of your range, where most voices change gear.',
    steps: (home) => notes(home, [7, 9, 11, 12, 14, 16]),
    passMark: 6,
    high: true,
  },
  {
    id: 'leaps',
    title: 'Leaping lines',
    task: 'Five quick notes with wide jumps, across your whole octave and past it.',
    trains: 'Everything at once: many notes, big jumps, far from home, and less time on each.',
    steps: (home) => [
      line(home, [0, 7, 4, 12, 7], 500),
      line(home, [12, 7, 4, 0, 4], 500),
      line(home, [0, 5, 2, 7, 12], 500),
      line(home, [4, 12, 9, 14, 12], 500),
    ],
    passMark: 3,
    high: true,
  },
  {
    id: 'upper-octave',
    title: 'The octave above',
    task: 'Up the scale from the octave above home to a fifth past it, and back.',
    trains: 'Singing above your comfortable range, in the real octave. Most voices change gear here.',
    steps: (home) => notes(home, [12, 14, 16, 17, 19, 17, 16, 14, 12]),
    passMark: 8,
    high: true,
  },
  {
    id: 'upper-hold',
    title: 'Hold it up high',
    task: 'Hold the note an octave above home in tune for 5 seconds.',
    trains: 'Steady breath at the top of your voice, where the pitch wants to sag.',
    steps: (home) => longHold(home, 12, 5),
    passMark: 1,
    high: true,
  },
  {
    id: 'upper-lines',
    title: 'High lines',
    task: 'Quick lines that climb from home into the octave above and stay there.',
    trains: 'Moving and landing up high at speed: the hardest thing in the course.',
    steps: (home) => [
      line(home, [7, 12, 16, 19, 16], 500),
      line(home, [12, 16, 14, 17, 19], 500),
      line(home, [19, 16, 12, 14, 12], 500),
      line(home, [0, 7, 12, 19, 12], 500),
    ],
    passMark: 3,
    high: true,
  },
];

/** Levels planned but not built, shown so the path ahead is visible. */
export const COMING_LEVELS = [
  'Loud and soft on one note',
  'Short phrases from real songs',
];

/**
 * A home note the app can build every level around. The levels reach 7
 * semitones below it and 19 above, and each of those needs a tone. A home
 * note too high or too low is moved by whole octaves, which is the same
 * note to the ear.
 */
export function usableHome(sungMidi: number): number {
  let home = Math.round(sungMidi);
  while (home - LOWEST_BELOW_HOME < LOWEST_TONE) home += 12;
  while (home + HIGHEST_ABOVE_HOME > HIGHEST_TONE) home -= 12;
  return home;
}

/**
 * Levels stop this far below the top easy note, in semitones: one step of the
 * scale. Claude's choice, not a finding: a note reached once on a slide is
 * harder to land on again and again.
 */
export const TOP_MARGIN = 2;

/** The highest note any level may ask for, or null before the top note is measured. */
export function ceiling(progress: Progress): number | null {
  return progress.top === null ? null : progress.top - TOP_MARGIN;
}

/** The lowest and highest notes of a level, in semitones from home. */
export function levelSpan(level: Level): { lowest: number; highest: number } {
  const home = 60;
  const ends = level.steps(home).flatMap((step) => {
    const path = stepPath(step);
    if (path !== null) return [path.lowest, path.highest];
    return step.midi === null ? [home] : [step.midi];
  });
  return { lowest: Math.min(...ends) - home, highest: Math.max(...ends) - home };
}

/**
 * How many semitones a level is moved down so its top note stays at or under
 * the ceiling. The whole level moves, so its tunes keep their shape. It is
 * never moved up.
 */
export function levelShift(progress: Progress, level: Level): number {
  const top = ceiling(progress);
  if (top === null || progress.home === null || level.id === 'home') return 0;
  return Math.max(0, progress.home + levelSpan(level).highest - top);
}

/**
 * True if a level cannot fit this voice yet: moved down far enough to clear
 * the ceiling, it would fall below the lowest note the course asks for. Such
 * a level waits, and does not hold up the ones after it.
 */
export function outOfReach(progress: Progress, level: Level): boolean {
  const shift = levelShift(progress, level);
  return shift > 0 && levelSpan(level).lowest - shift < -LOWEST_BELOW_HOME;
}

/**
 * The top easy note from the two tries at it: the lower of the two, because
 * that is the note reached both times. Null unless both tries found one above
 * the home note.
 */
export function foundTop(results: StepResult[], home: number): number | null {
  const tops = results.map((result) => (result.matched ? result.sungMidi : null));
  if (tops.length === 0 || tops.some((top) => top === null)) return null;
  const top = Math.min(...(tops as number[]));
  return top > home ? top : null;
}

/**
 * What to sing instead after a high level goes badly: the nearest earlier
 * level that is open and does not go as high. Null if there is none.
 */
export function easierLevel(progress: Progress, level: Level): Level | null {
  const height = (each: Level) => levelSpan(each).highest - levelShift(progress, each);
  const at = LEVELS.indexOf(level);
  for (let i = at - 1; i > 0; i--) {
    if (isOpen(progress, LEVELS[i]) && height(LEVELS[i]) < height(level)) return LEVELS[i];
  }
  return null;
}

export function isPassed(progress: Progress, level: Level): boolean {
  return progress.passed.includes(level.id);
}

/**
 * A level is open when it is the first, when the one before it is passed, or
 * when it is passed itself. The last case keeps a level open for a singer who
 * passed it before a new level was added in front of it. A level out of this
 * voice's reach is never open, and the one after it does not wait for it.
 */
export function isOpen(progress: Progress, level: Level): boolean {
  if (outOfReach(progress, level)) return false;
  let before = LEVELS.indexOf(level) - 1;
  while (before >= 0 && !isPassed(progress, LEVELS[before]) && outOfReach(progress, LEVELS[before])) before--;
  return before < 0 || isPassed(progress, level) || isPassed(progress, LEVELS[before]);
}

/** The first level not yet passed that this voice can reach, or null when there is none. */
export function nextLevel(progress: Progress): Level | null {
  return LEVELS.find((level) => !isPassed(progress, level) && !outOfReach(progress, level)) ?? null;
}

/** The steps of a level for this singer, under their ceiling. Level 1 needs no home note. */
export function levelSteps(progress: Progress, level: Level): Step[] {
  return level.steps((progress.home ?? 0) - levelShift(progress, level));
}

/** The score a level needs, on top of its pass mark: a B (2026-12-10). */
export const LEVEL_PASS_SCORE = 80;

/**
 * A level is passed by matching its pass mark and scoring a B or better
 * (Matthew, 2026-12-10: "a lot harder to beat"). From 2026-11-23 until then,
 * either one was enough, and a C did. Finding the home note needs only a
 * matched note, because every level after is built on the note it hears.
 */
export function didPass(level: Level, results: StepResult[]): boolean {
  const matched = results.filter((result) => result.matched).length >= level.passMark;
  if (level.id === 'home') return matched;
  return matched && (summarize(results).score ?? 0) >= LEVEL_PASS_SCORE;
}

/** Fold the results of one attempt at a level into the saved progress. */
export function applyResults(progress: Progress, level: Level, results: StepResult[]): Progress {
  let { home, lowestSung, highestSung, longestHoldMs } = progress;
  for (const result of results) {
    longestHoldMs = Math.max(longestHoldMs, result.heldMs);
    if (!result.matched || result.sungMidi === null) continue;
    lowestSung = lowestSung === null ? result.sungMidi : Math.min(lowestSung, result.sungMidi);
    highestSung = highestSung === null ? result.sungMidi : Math.max(highestSung, result.sungMidi);
  }
  const passedNow = didPass(level, results);
  if (level.id === 'home' && passedNow && results[0].sungMidi !== null) {
    home = usableHome(results[0].sungMidi);
  }
  const passed =
    passedNow && !progress.passed.includes(level.id) ? [...progress.passed, level.id] : progress.passed;
  return { ...progress, home, passed, longestHoldMs, lowestSung, highestSung };
}

export type Achievement = { title: string; detail: string; earned: boolean };

export function achievements(progress: Progress): Achievement[] {
  const range =
    progress.lowestSung === null || progress.highestSung === null
      ? 0
      : progress.highestSung - progress.lowestSung + 1;
  const has = (id: string) => progress.passed.includes(id);
  return [
    { title: 'First note', detail: 'Found your home note', earned: has('home') },
    { title: 'On pitch', detail: 'Matched a note you were given', earned: has('match') },
    { title: 'Steady breath', detail: 'Held a note in tune for 5 seconds', earned: progress.longestHoldMs >= 5000 },
    { title: 'Tune carrier', detail: 'Sang four-note patterns back', earned: has('patterns') },
    { title: 'Full octave', detail: 'Sang a whole major scale', earned: has('octave') },
    { title: 'Smooth slider', detail: 'Followed slides between notes', earned: has('slides') },
    { title: 'Long breath', detail: 'Held a note in tune for 10 seconds', earned: progress.longestHoldMs >= 10_000 },
    { title: 'Octave range', detail: 'Matched notes a full octave apart', earned: range >= 13 },
    { title: 'Octave and a half', detail: 'Matched notes 19 or more apart', earned: range >= 19 },
  ];
}

/** Read saved progress back, tolerating anything missing or malformed. */
export function parseProgress(text: string | null): Progress {
  if (text === null) return NEW_PROGRESS;
  try {
    const saved = JSON.parse(text) as Partial<Progress>;
    const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
    return {
      home: number(saved.home),
      passed: Array.isArray(saved.passed)
        ? saved.passed.filter((id): id is string => LEVELS.some((level) => level.id === id))
        : [],
      longestHoldMs: number(saved.longestHoldMs) ?? 0,
      lowestSung: number(saved.lowestSung),
      highestSung: number(saved.highestSung),
      top: number(saved.top),
    };
  } catch {
    return NEW_PROGRESS;
  }
}
