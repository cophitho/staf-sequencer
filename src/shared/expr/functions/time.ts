// Time functions (NI "Time Expression Functions"). The clock is env.now (deterministic in tests) and the
// engine start time is env.engineStartTime. Strings use the US English layout (M/D/YYYY, h:mm:ss AM).
import type { Arg, FnCtx, FnDef } from './types';
import { bool, num } from './types';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const now = (fx: FnCtx) => fx.env.now?.() ?? new Date();

/** The time to report: the optional timestamp argument, else now. Timestamps count from engine start by default. */
function when(fx: FnCtx, a: Arg[], tsAt: number): Date {
  if (!a[tsAt]) return now(fx);
  const seconds = num(fx, a, tsAt);
  const fromInit = bool(fx, a, tsAt + 1, true);
  return new Date((fromInit ? fx.state.started : 0) + seconds * 1000);
}

const two = (n: number) => String(n).padStart(2, '0');

export const TIME_FUNCTIONS: FnDef[] = [
  {
    name: 'Date', group: 'Time', min: 0, max: 7, out: [1, 2, 3, 4],
    sig: 'String Date(Boolean longFormat = False, [Out] [Number year], [Out] [Number month], [Out] [Number monthDay], [Out] [Number weekDay], [Number timeStampInSeconds], [Boolean baseTimeIsInitTime])',
    notes: 'Current (or given) date: "12/14/2026", or "Monday, December 14, 2026" in long format. weekDay is 1 (Sunday) to 7. A timestamp counts from engine start unless baseTimeIsInitTime is False (then from 1970 UTC).',
    impl: (a, fx) => {
      const d = when(fx, a, 5);
      a[1]?.set(d.getFullYear());
      a[2]?.set(d.getMonth() + 1);
      a[3]?.set(d.getDate());
      a[4]?.set(d.getDay() + 1);
      return bool(fx, a, 0, false)
        ? `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`
        : `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
    },
  },
  {
    name: 'Seconds', group: 'Time', min: 0, max: 1, sig: 'Number Seconds(Boolean returnSecondsSinceStartup = True)',
    notes: 'Seconds since the engine started (default), or since midnight 1 January 1970 UTC when passed False.',
    impl: (a, fx) => {
      const t = now(fx).getTime();
      return bool(fx, a, 0, true) ? (t - fx.state.started) / 1000 : t / 1000;
    },
  },
  {
    name: 'Time', group: 'Time', min: 0, max: 7, out: [1, 2, 3, 4],
    sig: 'String Time(Boolean force24HourFormat = False, [Out] [Number hours], [Out] [Number minutes], [Out] [Number seconds], [Out] [Number milliseconds], [Number timeStampInSeconds], [Boolean baseTimeIsInitTime])',
    notes: 'Current (or given) time: "9:05:07 AM", or "09:05:07" when forced to 24-hour format.',
    impl: (a, fx) => {
      const d = when(fx, a, 5);
      a[1]?.set(d.getHours());
      a[2]?.set(d.getMinutes());
      a[3]?.set(d.getSeconds());
      a[4]?.set(d.getMilliseconds());
      if (bool(fx, a, 0, false)) return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
      const h = d.getHours() % 12 || 12;
      return `${h}:${two(d.getMinutes())}:${two(d.getSeconds())} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
    },
  },
];
