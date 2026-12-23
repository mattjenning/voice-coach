import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback } from 'react';

import { ThemedText } from '@/components/themed-text';
import { Button, ListRow, Screen } from '@/components/ui';
import { useCheckups } from '@/hooks/use-checkups';
import { useDaily } from '@/hooks/use-daily';
import { checkupDue, nextCheckupDay, shortDay } from '@/lib/checkup';
import { dayKey, doneToday, streakNow } from '@/lib/daily';

type Mode = {
  href: Href;
  title: string;
  line: string;
  /** A plain remark for a mode that is not finished. */
  note?: string;
};

const MODES: Mode[] = [
  {
    href: '/progression',
    title: 'Progression',
    line: 'Eighteen levels, easy to hard, built around your own voice.',
  },
  {
    href: '/quick',
    title: 'Free practice',
    line: 'Pick your own: scales, slides, runs of notes or volume.',
  },
  {
    href: '/song',
    title: 'Song mode',
    line: 'Master Amazing Grace a line at a time. The app sings, then you do.',
  },
];

export default function StartScreen() {
  const { daily, loaded, reload } = useDaily();
  const { log, loaded: logLoaded, reload: reloadLog } = useCheckups();
  // This screen stays open underneath the others, so read the record again each time it comes back.
  useFocusEffect(
    useCallback(() => {
      reload();
      reloadLog();
    }, [reload, reloadLog]),
  );

  const today = dayKey(new Date());
  const streak = streakNow(daily, today);
  const done = doneToday(daily, today);
  const checkupDay = nextCheckupDay(log);
  const inARow = streak === 1 ? '1 day in a row' : `${streak} days in a row`;
  return (
    <Screen
      title="Voice Coach"
      subtitle={
        !loaded
          ? 'Three minutes a day.'
          : done
            ? `Done for today. ${inARow}.`
            : streak > 0
              ? `${inARow}. Today keeps it going.`
              : 'Three minutes a day. Start here.'
      }>
      <Button
        primary={!done}
        label={done ? 'Practice again today' : "Today's practice"}
        onPress={() => router.push('/today')}
      />
      <ListRows />
      {logLoaded && (
        <ListRow
          title="Check-up"
          detail="The same two-minute test every four weeks. It shows whether you are getting better."
          note={
            checkupDay === null
              ? 'Take the first one to set your starting point.'
              : checkupDue(log, today)
                ? 'Due now.'
                : `Next one ${shortDay(checkupDay)}.`
          }
          onPress={() => router.push('/checkup')}
        />
      )}
      <ThemedText type="small" themeColor="textSecondary">
        Your voice is analyzed on this phone. It is never recorded or sent anywhere.
      </ThemedText>
    </Screen>
  );
}

function ListRows() {
  return (
    <>
      {MODES.map((mode) => (
        <ListRow
          key={mode.title}
          title={mode.title}
          detail={mode.line}
          note={mode.note}
          onPress={() => router.push(mode.href)}
        />
      ))}
    </>
  );
}
