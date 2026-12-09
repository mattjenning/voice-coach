/**
 * What the app's notes sound like: a soft, sung "oh", in place of the old
 * buzzy tone (Matthew, 2026-12-09: "make the sample note more pleasant").
 *
 * A voice gets its color from two things. Its overtones fade the higher they
 * go, which takes away the buzz. And the mouth lifts a few bands of pitch,
 * called formants, whatever note is sung: for "oh" they sit near 450 Hz and
 * 850 Hz. That second part also keeps low notes audible on a phone speaker,
 * which is silent below about 300 Hz: a low note's overtones near those bands
 * stay strong, and the ear works out the pitch from them.
 *
 * Weaker singers also match a human voice better than a synthetic tone
 * (the study "Pitch matching in poor singers: human model advantage",
 * read as a title and summary only), which is why the target is a voice and
 * not, say, a piano.
 *
 * Pure maths. Used by scripts/make-tones.mts for the held notes, and by the
 * slide and phrase sounds, so every sound in the app has the same voice.
 */

/** Overtones above this are left out: the top of what a phone speaker carries well. */
const TOP_HZ = 4500;
/** At most this many overtones, which is plenty for the lowest note, C2. */
const MOST = 40;

/** The bands the mouth lifts for "oh": where, how wide, and how strongly. */
const FORMANTS = [
  { hz: 450, width: 160, gain: 1 },
  { hz: 850, width: 220, gain: 0.55 },
  { hz: 2700, width: 400, gain: 0.06 },
];

/** How strong each overtone of a note is, from the note itself (index 0) up. Loudness is relative. */
export function overtoneGains(hz: number, sampleRate: number): number[] {
  const gains: number[] = [];
  const top = Math.min(TOP_HZ, sampleRate / 2 - 200);
  for (let k = 1; k <= MOST && hz * k < top; k++) {
    const f = hz * k;
    // The voice's own fade: each overtone softer than the last.
    const source = 1 / k ** 1.1;
    let mouth = 0.12;
    for (const band of FORMANTS) mouth += band.gain * Math.exp(-(((f - band.hz) / band.width) ** 2));
    gains.push(source * mouth);
  }
  return gains;
}

/**
 * One sample of the voice, given how far through its cycle the wave is
 * (`phase`, in radians) and the gains from `overtoneGains`.
 *
 * The overtones are added with a running rule instead of one sine each:
 * sin((k+1)x) = 2 cos(x) sin(kx) − sin((k−1)x). Same sound, far less work,
 * which matters because the phone makes slide sounds while you wait.
 */
export function voiceSample(phase: number, gains: number[]): number {
  const twoCos = 2 * Math.cos(phase);
  let before = 0;
  let now = Math.sin(phase);
  let sum = 0;
  for (let k = 0; k < gains.length; k++) {
    sum += gains[k] * now;
    const next = twoCos * now - before;
    before = now;
    now = next;
  }
  return sum;
}
