import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { CheckupChart } from '@/components/checkup-chart';
import { ExercisePlayer } from '@/components/exercise-player';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, Label, Screen } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { modePages } from '@/hooks/mode-pages';
import { useCheckups } from '@/hooks/use-checkups';
import { useProgress } from '@/hooks/use-progress';
import { useTheme } from '@/hooks/use-theme';
import {
  addCheckup,
  checkupBase,
  checkupDue,
  checkupLine,
  checkupSteps,
  nextCheckupDay,
  scoreCheckup,
  shortDay,
  type Checkup,
} from '@/lib/checkup';
import { dayKey } from '@/lib/daily';
import { LEVELS, applyResults, didPass, levelSteps } from '@/lib/progression';

/** Finding the home note is level 1 of Progression. The check-up needs it too. */
const HOME_LEVEL = LEVELS[0];

/** The pages of the check-up. Singing and its result take each other's place. */
type View_ =
  | { name: 'intro' }
  | { name: 'home' }
  | { name: 'singing' }
  /** Null when the test could not be scored. */
  | { name: 'result'; taken: Checkup | null };

function useShared() {
  const { progress, loaded: progressLoaded, save: saveProgress } = useProgress();
  const { log, loaded: logLoaded, save: saveLog } = useCheckups();
  const [missedHome, setMissedHome] = useState(false);
  return { progress, saveProgress, log, saveLog, loaded: progressLoaded && logLoaded, missedHome, setMissedHome };
}

export const CheckupPages = modePages<View_, ReturnType<typeof useShared>>({ name: 'intro' }, useShared);

/** The three parts of one check-up, each with its own score. */
function Parts({ taken }: { taken: Checkup }) {
  const theme = useTheme();
  const rows: [string, number][] = [
    ['One note', taken.one],
    ['Two notes', taken.two],
    ['Four notes', taken.four],
  ];
  return (
    <View>
      {rows.map(([name, score]) => (
        <View key={name} style={[styles.row, { borderBottomColor: theme.textSecondary }]}>
          <ThemedText themeColor="textSecondary">{name}</ThemedText>
          <ThemedText type="smallBold">{`${score}%`}</ThemedText>
        </View>
      ))}
    </View>
  );
}

export default function CheckupScreen() {
  const theme = useTheme();
  const { view, shared, push, replace, back, leave } = CheckupPages.usePage();
  const { progress, saveProgress, log, saveLog, loaded, missedHome, setMissedHome } = shared;
  const today = dayKey(new Date());

  if (!loaded) {
    return (
      <Screen back title="Check-up">
        <ThemedText themeColor="textSecondary">Loading your check-ups.</ThemedText>
      </Screen>
    );
  }

  if (view.name === 'home') {
    return (
      <Screen title={HOME_LEVEL.title} subtitle={HOME_LEVEL.task}>
        <ExercisePlayer
          steps={levelSteps(progress, HOME_LEVEL)}
          onDone={(results) => {
            saveProgress(applyResults(progress, HOME_LEVEL, results));
            setMissedHome(!didPass(HOME_LEVEL, results));
            back();
          }}
          onQuit={back}
        />
      </Screen>
    );
  }

  if (view.name === 'singing' && progress.home !== null) {
    const base = checkupBase(log, progress.home, progress.top);
    return (
      <Screen title="Check-up" subtitle="Hear it, then sing it back. The app does not show how you are doing until the end.">
        <ExercisePlayer
          hidden
          steps={checkupSteps(base)}
          onDone={(results) => {
            const taken = scoreCheckup(results, today);
            if (taken !== null) saveLog(addCheckup(log, base, taken));
            replace({ name: 'result', taken });
          }}
          onQuit={back}
        />
      </Screen>
    );
  }

  const next = nextCheckupDay(log);

  if (view.name === 'result') {
    const { taken } = view;
    if (taken === null) {
      return (
        <Screen title="Not scored" subtitle="The app did not hear you, so nothing was saved.">
          <Button primary label="Try it again" onPress={() => replace({ name: 'singing' })} />
          <Button label="Done" onPress={leave} />
        </Screen>
      );
    }
    return (
      <Screen
        title={`${taken.score}%`}
        subtitle={`Check-up done.${next === null ? '' : ` The next one is ${shortDay(next)}.`}`}>
        <Card>
          <Label>Your scores</Label>
          <CheckupChart results={log.results} />
          <ThemedText>{checkupLine(log)}</ThemedText>
        </Card>
        <Card>
          <Label>Today, part by part</Label>
          <Parts taken={taken} />
        </Card>
        <Button primary label="Done" onPress={leave} />
      </Screen>
    );
  }

  // The intro.
  const due = checkupDue(log, today);
  const last = log.results[log.results.length - 1];
  const redo = last !== undefined && last.day === today;
  return (
    <Screen
      back
      title="Check-up"
      subtitle={
        due
          ? 'The same two-minute test every four weeks, to show whether you are getting better.'
          : `Your next check-up is ${next === null ? 'today' : shortDay(next)}.`
      }>
      {progress.home === null ? (
        <Card>
          <Label>First, your home note</Label>
          <ThemedText themeColor="textSecondary">
            {missedHome
              ? 'The app did not catch a steady note that time. Sing "ah" a little louder and hold it still for 2 seconds.'
              : 'Sing "ah" on any note that feels easy. The test is built around it.'}
          </ThemedText>
          <Button
            primary
            label={missedHome ? 'Try again' : 'Find my home note'}
            onPress={() => push({ name: 'home' })}
          />
        </Card>
      ) : due ? (
        <Card>
          <Label>About two minutes</Label>
          <ThemedText themeColor="textSecondary">
            Six single notes, four pairs and four short tunes. They are the same every time. The pitch display stays off,
            so you sing by ear. Find a quiet room and warm up first.
          </ThemedText>
          <Button primary label="Start the check-up" onPress={() => push({ name: 'singing' })} />
        </Card>
      ) : redo ? (
        <Card>
          <Label>Did something go wrong today?</Label>
          <ThemedText themeColor="textSecondary">
            If a noise or a phone call spoiled it, take it again. The new score replaces today&apos;s.
          </ThemedText>
          <Button label="Take it again" onPress={() => push({ name: 'singing' })} />
        </Card>
      ) : null}
      {log.results.length > 0 && (
        <Card>
          <Label>Your scores</Label>
          <CheckupChart results={log.results} />
          <ThemedText>{checkupLine(log)}</ThemedText>
          <View>
            {[...log.results].reverse().map((each) => (
              <View key={each.day} style={[styles.row, { borderBottomColor: theme.textSecondary }]}>
                <ThemedText themeColor="textSecondary">{shortDay(each.day)}</ThemedText>
                <ThemedText type="smallBold">{`${each.score}%`}</ThemedText>
              </View>
            ))}
          </View>
        </Card>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: Spacing.two,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
