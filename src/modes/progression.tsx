import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ExercisePlayer } from '@/components/exercise-player';
import { ReportCard } from '@/components/report-card';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, Label, Screen } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useProgress } from '@/hooks/use-progress';
import { modePages } from '@/hooks/mode-pages';
import { useTheme } from '@/hooks/use-theme';
import { reachSteps, type StepResult } from '@/lib/exercise';
import { noteName } from '@/lib/notes';
import {
  COMING_LEVELS,
  LEVELS,
  NEW_PROGRESS,
  achievements,
  applyResults,
  ceiling,
  didPass,
  easierLevel,
  foundTop,
  isOpen,
  isPassed,
  levelShift,
  levelSteps,
  nextLevel,
  outOfReach,
  type Level,
  type Progress,
} from '@/lib/progression';

/**
 * The pages of Progression. Each is a real page, so the phone's swipe back
 * shows the page underneath. A level and its result take each other's place,
 * so a swipe back from either lands on the list of levels.
 */
type View_ =
  | { name: 'path' }
  /** About to look for the top easy note. `then` is the level that asked for it. */
  | { name: 'top'; then: Level | null; missed: boolean }
  | { name: 'finding'; then: Level | null }
  | { name: 'found'; then: Level | null }
  /** A high level, about to start: a word about strain first. */
  | { name: 'ready'; level: Level }
  | { name: 'singing'; level: Level }
  | { name: 'result'; level: Level; results: StepResult[]; passed: boolean };

/** Progress is read once for all the pages, so a result shows on the list at once. */
export const ProgressionPages = modePages<View_, ReturnType<typeof useProgress>>({ name: 'path' }, useProgress);

/** Said before every high level (2026-12-22), after the advice of the US voice health institute, NIDCD. */
const STRAIN = 'This should feel easy. Stop if your throat is tight, hoarse or tired.';

/** "1 note", "5 notes": the app calls a semitone a note. */
const notesDown = (count: number) => (count === 1 ? '1 note' : `${count} notes`);

function LevelRow({
  level,
  number,
  progress,
  onStart,
}: {
  level: Level;
  number: number;
  progress: Progress;
  onStart: () => void;
}) {
  const passed = isPassed(progress, level);
  const open = isOpen(progress, level);
  const waits = outOfReach(progress, level);
  const isNext = nextLevel(progress) === level;
  return (
    <View style={[styles.level, !open && styles.locked]}>
      <View style={styles.levelText}>
        <ThemedText type="smallBold" themeColor={passed ? 'text' : 'textSecondary'}>
          {passed ? `Level ${number}, passed` : open ? `Level ${number}` : waits ? `Level ${number}, too high for now` : `Level ${number}, locked`}
        </ThemedText>
        <ThemedText style={styles.levelTitle}>{level.title}</ThemedText>
        {open && (
          <ThemedText type="small" themeColor="textSecondary">
            {level.trains}
          </ThemedText>
        )}
      </View>
      {open && <Button primary={isNext} label={passed ? 'Again' : 'Start'} onPress={onStart} />}
    </View>
  );
}

export default function ProgressionScreen() {
  const theme = useTheme();
  const { view, shared, push, replace, back, toFirst } = ProgressionPages.usePage();
  const { progress, loaded, save } = shared;
  const [erasing, setErasing] = useState(false);

  /** Go to a page. From the list it opens on top; from any other it takes its place. */
  const go = (to: View_) => (view.name === 'path' ? push(to) : replace(to));
  /**
   * Start a level. A high one opens with a word about strain, and the first
   * high one with finding the singer's top easy note.
   */
  const start = (level: Level) => {
    if (!level.high) go({ name: 'singing', level });
    else if (progress.top === null) go({ name: 'top', then: level, missed: false });
    else go({ name: 'ready', level });
  };
  const top = ceiling(progress);

  if (view.name === 'top') {
    return (
      <Screen
        title={view.missed ? 'Not caught' : 'Your top easy note'}
        subtitle={
          view.missed
            ? 'The app needs a note above your home note, held for a second, both times.'
            : 'The high levels stop below the highest note that feels easy to you. Find it first.'
        }>
        <Card>
          <Label>Twice, about 10 seconds each</Label>
          <ThemedText themeColor="textSecondary">
            Start on an easy &quot;ah&quot;. Slide up gently. Hold the last note that still feels easy for a second or
            two, then go quiet. Do not push for a higher one: the lower of your two tries is the one that counts.
          </ThemedText>
          <ThemedText>{STRAIN}</ThemedText>
          <Button
            primary
            label={view.missed ? 'Try again' : 'Start'}
            onPress={() => replace({ name: 'finding', then: view.then })}
          />
        </Card>
        <Button label="Not today" onPress={back} />
      </Screen>
    );
  }

  if (view.name === 'finding') {
    return (
      <Screen title="Slide up" subtitle={STRAIN}>
        <ExercisePlayer
          steps={reachSteps(progress.home ?? 0)}
          onDone={(results) => {
            const found = foundTop(results, progress.home ?? 0);
            if (found === null) {
              replace({ name: 'top', then: view.then, missed: true });
              return;
            }
            save({ ...progress, top: found });
            replace({ name: 'found', then: view.then });
          }}
          onQuit={back}
        />
      </Screen>
    );
  }

  if (view.name === 'found' && progress.top !== null && top !== null) {
    const { then } = view;
    const waits = then !== null && outOfReach(progress, then);
    return (
      <Screen title="Found it" subtitle="The highest note you held both times.">
        <Card>
          <Label>Your top easy note</Label>
          <ThemedText type="subtitle">{noteName(progress.top)}</ThemedText>
          <ThemedText themeColor="textSecondary">
            {`No level will ask for a note above ${noteName(top)}. Measure again whenever you like: that is the only way the limit moves.`}
          </ThemedText>
          {waits && (
            <ThemedText>{`${then.title} needs more room than that, so it waits. The other levels do not wait for it.`}</ThemedText>
          )}
        </Card>
        {then !== null && !waits && (
          <Button primary label={`Next: ${then.title}`} onPress={() => start(then)} />
        )}
        <Button primary={then === null || waits} label="All levels" onPress={toFirst} />
      </Screen>
    );
  }

  if (view.name === 'ready') {
    const { level } = view;
    const shift = levelShift(progress, level);
    return (
      <Screen title={level.title} subtitle={level.task}>
        <Card>
          <Label>Before you start</Label>
          <ThemedText>{STRAIN}</ThemedText>
          <ThemedText themeColor="textSecondary">
            {`${
              shift > 0
                ? `This level is set ${notesDown(shift)} lower for you, so it stays`
                : 'This level stays'
            } below your top easy note, ${noteName(progress.top ?? 0)}.`}
          </ThemedText>
          <Button primary label="Start" onPress={() => replace({ name: 'singing', level })} />
        </Card>
        <Button label="Measure my top note again" onPress={() => replace({ name: 'top', then: level, missed: false })} />
        <Button label="Not today" onPress={back} />
      </Screen>
    );
  }

  if (view.name === 'singing') {
    const { level } = view;
    return (
      <Screen title={level.title} subtitle={level.task}>
        <ExercisePlayer
          steps={levelSteps(progress, level)}
          onDone={(results) => {
            save(applyResults(progress, level, results));
            replace({ name: 'result', level, results, passed: didPass(level, results) });
          }}
          onQuit={back}
        />
      </Screen>
    );
  }

  if (view.name === 'result') {
    const { level, results, passed } = view;
    const upNext = nextLevel(progress);
    const lower = !passed && level.high ? easierLevel(progress, level) : null;
    const foundHome = level.id === 'home' && passed && progress.home !== null;
    return (
      <Screen
        title={passed ? 'Level passed' : 'Not yet'}
        subtitle={
          passed
            ? level.title
            : level.id === 'home'
              ? `${level.title} needs ${level.passMark} of ${results.length}. Have another go.`
              : `${level.title} needs ${level.passMark} of ${results.length} and a B, in the octave played. Have another go.`
        }>
        {foundHome && progress.home !== null && (
          <Card>
            <Label>Your home note</Label>
            <ThemedText type="subtitle">{noteName(progress.home)}</ThemedText>
            <ThemedText themeColor="textSecondary">
              Every level from here is built around this note.
            </ThemedText>
          </Card>
        )}
        <ReportCard notes={results.length > 1} title="This level" results={results} />
        {passed && upNext !== null && (
          <Button primary label={`Next: ${upNext.title}`} onPress={() => start(upNext)} />
        )}
        {!passed && level.high && (
          <Card>
            <Label>How does your throat feel?</Label>
            <ThemedText>If it is tight, hoarse or tired, stop for today. If it feels fine, sing something lower first.</ThemedText>
            {lower !== null && <Button primary label={`Go lower: ${lower.title}`} onPress={() => start(lower)} />}
          </Card>
        )}
        <Button primary={!passed && lower === null} label="Try it again" onPress={() => start(level)} />
        <Button label="All levels" onPress={toFirst} />
      </Screen>
    );
  }

  const earned = achievements(progress);
  return (
    <Screen
      back
      title="Progression"
      subtitle="Eighteen levels from your first note, easy to hard. Each trains one thing and opens the next.">
      {!loaded ? (
        <ThemedText themeColor="textSecondary">Loading your progress.</ThemedText>
      ) : (
        <>
          <Card>
            <Label>
              {progress.home === null ? 'Start here' : `Home note ${noteName(progress.home)}`}
            </Label>
            {LEVELS.map((level, i) => (
              <LevelRow
                key={level.id}
                level={level}
                number={i + 1}
                progress={progress}
                onStart={() => start(level)}
              />
            ))}
          </Card>

          {progress.home !== null && progress.top !== null && top !== null && (
            <Card>
              <Label>{`Top easy note ${noteName(progress.top)}`}</Label>
              <ThemedText themeColor="textSecondary">
                {`No level goes above ${noteName(top)}. If high notes have become easier, or harder, measure again.`}
              </ThemedText>
              <Button label="Measure again" onPress={() => push({ name: 'top', then: null, missed: false })} />
            </Card>
          )}

          <Card>
            <Label>Achievements</Label>
            {earned.map((each) => (
              <View key={each.title} style={styles.achievement}>
                <View
                  style={[
                    styles.medal,
                    {
                      borderColor: theme.text,
                      backgroundColor: each.earned ? theme.tune : 'transparent',
                    },
                    !each.earned && styles.locked,
                  ]}
                />
                <View style={styles.levelText}>
                  <ThemedText style={styles.levelTitle}>{each.title}</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {each.detail}
                  </ThemedText>
                </View>
              </View>
            ))}
          </Card>

          <Card>
            <Label>Coming later</Label>
            {COMING_LEVELS.map((line) => (
              <ThemedText key={line} themeColor="textSecondary">
                {line}
              </ThemedText>
            ))}
          </Card>

          {progress.passed.length > 0 && !erasing && (
            <Button label="Start over from level 1" onPress={() => setErasing(true)} />
          )}
          {erasing && (
            <Card>
              <ThemedText>
                Erase your home note, top easy note, passed levels and achievements? This cannot be undone.
              </ThemedText>
              <Button
                label="Yes, erase my progress"
                onPress={() => {
                  save(NEW_PROGRESS);
                  setErasing(false);
                }}
              />
              <Button primary label="Keep my progress" onPress={() => setErasing(false)} />
            </Card>
          )}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  level: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  locked: {
    opacity: 0.45,
  },
  levelText: {
    flex: 1,
    gap: Spacing.half,
  },
  levelTitle: {
    fontSize: 19,
    lineHeight: 24,
    fontWeight: 700,
  },
  medal: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
  },
  achievement: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
});
