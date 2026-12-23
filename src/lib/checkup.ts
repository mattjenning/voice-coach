/**
 * The four-week check-up: the same short test every time, with the pitch
 * display hidden, so its scores can be compared (2026-12-22).
 *
 * Practice scores cannot show whether a singer is getting better: the
 * exercises change, get harder, and show the pitch while it is sung. The
 * check-up keeps all of that still. The tunes never change, they stay on the
 * notes chosen at the first check-up even if the home note is found again
 * later, and nothing on screen helps.
 *
 * It has the three tasks the studies of singing accuracy use: single notes,
 * two notes, and four notes (Demorest and Pfordresher 2015). Every one is
 * scored the same way: the share of the time spent within half a semitone (50
 * cents) of the note, the same width those studies count as right. Any octave
 * counts. The time counts too, so it is stricter than their scoring, and its
 * percentages should not be set beside theirs.
 *
 * Pure logic. The clock and the saved copy are passed in.
 */
import { dayKey, daysApart } from './daily.ts';
import { phraseStep, type Step, type StepResult } from './exercise.ts';
import { noteName } from './notes.ts';
import { TOP_MARGIN } from './progression.ts';
import { noteScore } from './report.ts';

/** Four weeks. Claude's choice: long enough for practice to show, short enough to remember. */
export const CHECKUP_DAYS = 28;

/** The tunes, in semitones from the base note. They stay inside one octave, five below to seven above. */
const ONE = [[0], [4], [-3], [7], [2], [-5]];
const TWO = [[0, 4], [2, -3], [7, 2], [-1, 4]];
const FOUR = [[0, 4, 2, 7], [-5, -1, 2, -3], [7, 4, 0, 2], [-1, 2, -5, 0]];
const HIGHEST_ABOVE_BASE = 7;

const ONE_MS = 2000;
const TWO_MS = 800;
const FOUR_MS = 600;

export type Checkup = {
  /** The day it was taken, as "2026-12-23" in the phone's own time. */
  day: string;
  /** 0 to 100: the average of the three parts, so each counts the same. */
  score: number;
  one: number;
  two: number;
  four: number;
};

export type CheckupLog = {
  /** The note every check-up is built on, set by the first one. Null until then. */
  base: number | null;
  /** Oldest first. */
  results: Checkup[];
};

export const NEW_CHECKUPS: CheckupLog = { base: null, results: [] };

/** The note to build check-ups on: the first one's, or else the home note, kept under the top easy note. */
export function checkupBase(log: CheckupLog, home: number, top: number | null): number {
  if (log.base !== null) return log.base;
  return top === null ? home : Math.min(home, top - TOP_MARGIN - HIGHEST_ABOVE_BASE);
}

/** The whole test: six single notes, four pairs, four tunes of four. */
export function checkupSteps(base: number): Step[] {
  const make = (tunes: number[][], ms: number) =>
    tunes.map((tune) => {
      const notes = tune.map((above) => ({ midi: base + above, ms }));
      return phraseStep(notes.map((note) => noteName(note.midi)).join(' '), notes);
    });
  return [...make(ONE, ONE_MS), ...make(TWO, TWO_MS), ...make(FOUR, FOUR_MS)];
}

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Score a finished test. Null if it was not finished, or if no singing was heard at all. */
export function scoreCheckup(results: StepResult[], day: string): Checkup | null {
  if (results.length !== ONE.length + TWO.length + FOUR.length) return null;
  if (results.every((result) => result.closestCents === null)) return null;
  const part = (from: number, count: number) => average(results.slice(from, from + count).map(noteScore));
  const one = part(0, ONE.length);
  const two = part(ONE.length, TWO.length);
  const four = part(ONE.length + TWO.length, FOUR.length);
  return {
    day,
    score: Math.round(average([one, two, four])),
    one: Math.round(one),
    two: Math.round(two),
    four: Math.round(four),
  };
}

/** Add a test to the log. A second one on the same day takes the first one's place. */
export function addCheckup(log: CheckupLog, base: number, taken: Checkup): CheckupLog {
  return { base, results: [...log.results.filter((each) => each.day !== taken.day), taken] };
}

/** The day the next check-up is due, or null if there has never been one. */
export function nextCheckupDay(log: CheckupLog): string | null {
  const last = log.results[log.results.length - 1];
  if (last === undefined) return null;
  const [year, month, date] = last.day.split('-').map(Number);
  return dayKey(new Date(year, month - 1, date + CHECKUP_DAYS, 12));
}

/** True when a check-up is due: there has been none yet, or four weeks have gone by. */
export function checkupDue(log: CheckupLog, today: string): boolean {
  const next = nextCheckupDay(log);
  return next === null || daysApart(next, today) >= 0;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-23" gives "Dec 23". */
export function shortDay(day: string): string {
  const [, month, date] = day.split('-').map(Number);
  return `${MONTHS[month - 1]} ${date}`;
}

/** What the scores so far say, in one or two plain sentences. Null before the first test. */
export function checkupLine(log: CheckupLog): string | null {
  const { results } = log;
  if (results.length === 0) return null;
  if (results.length === 1) return 'This is your starting point. The next one shows which way you are going.';
  const change = results[results.length - 1].score - results[0].score;
  const size = Math.abs(change);
  const points = size === 1 ? '1 point' : `${size} points`;
  const moved =
    change === 0
      ? 'Level with your first check-up.'
      : `${change > 0 ? 'Up' : 'Down'} ${points} since your first check-up.`;
  return results.length === 2
    ? `${moved} One test can be off because of a cold or a noisy room, so wait for a third before you trust it.`
    : moved;
}

/** Read the saved log back, tolerating anything missing or malformed. */
export function parseCheckups(text: string | null): CheckupLog {
  if (text === null) return NEW_CHECKUPS;
  try {
    const saved = JSON.parse(text) as Partial<CheckupLog> | null;
    if (saved === null || typeof saved !== 'object') return NEW_CHECKUPS;
    const isScore = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
    const results = (Array.isArray(saved.results) ? saved.results : []).filter(
      (each): each is Checkup =>
        each !== null &&
        typeof each === 'object' &&
        typeof each.day === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(each.day) &&
        [each.score, each.one, each.two, each.four].every(isScore),
    );
    const base = typeof saved.base === 'number' && Number.isFinite(saved.base) ? saved.base : null;
    // Scores with no base note cannot be repeated on the same notes, so neither is any use alone.
    return base === null || results.length === 0 ? NEW_CHECKUPS : { base, results };
  } catch {
    return NEW_CHECKUPS;
  }
}
