export interface LocalDateTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function getLocalDateTime(date: Date, timezone: string): LocalDateTime {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

function parseLocalTime(
  value: string,
): Omit<LocalDateTime, 'year' | 'month' | 'day'> {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
  if (!match) {
    throw new RangeError('Quiet-hour times must use HH:mm or HH:mm:ss');
  }
  return {
    hour: Number(match[1]),
    minute: Number(match[2]),
    second: Number(match[3] ?? 0),
  };
}

function sameLocalTime(left: LocalDateTime, right: LocalDateTime): boolean {
  return (
    left.year === right.year &&
    left.month === right.month &&
    left.day === right.day &&
    left.hour === right.hour &&
    left.minute === right.minute &&
    left.second === right.second
  );
}

function candidatesForLocalTime(
  local: LocalDateTime,
  timezone: string,
): number[] {
  const wallTime = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    local.second,
  );
  const offsets = new Set<number>();

  for (let offsetHours = -36; offsetHours <= 36; offsetHours += 6) {
    const sample = wallTime + offsetHours * 60 * 60 * 1000;
    const parts = getLocalDateTime(new Date(sample), timezone);
    const representedAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    offsets.add(representedAsUtc - Math.floor(sample / 1000) * 1000);
  }

  return [...offsets]
    .map((offset) => wallTime - offset)
    .filter((candidate) =>
      sameLocalTime(getLocalDateTime(new Date(candidate), timezone), local),
    )
    .sort((left, right) => left - right);
}

function resolveBoundary(local: LocalDateTime, timezone: string): number {
  const directCandidates = candidatesForLocalTime(local, timezone);
  if (directCandidates.length > 0) {
    return directCandidates[0];
  }

  const wallTime = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    local.second,
  );
  for (let minute = 1; minute <= 24 * 60; minute += 1) {
    const shifted = new Date(wallTime + minute * 60_000);
    const nextLocalTime = {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour: shifted.getUTCHours(),
      minute: shifted.getUTCMinutes(),
      second: shifted.getUTCSeconds(),
    };
    const candidates = candidatesForLocalTime(nextLocalTime, timezone);
    if (candidates.length > 0) {
      return candidates[0];
    }
  }

  throw new RangeError(`Unable to resolve quiet-hour boundary in ${timezone}`);
}

function addLocalDays(
  local: Pick<LocalDateTime, 'year' | 'month' | 'day'>,
  days: number,
): Pick<LocalDateTime, 'year' | 'month' | 'day'> {
  const date = new Date(
    Date.UTC(local.year, local.month - 1, local.day + days),
  );
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function secondsSinceMidnight(time: ReturnType<typeof parseLocalTime>): number {
  return time.hour * 3600 + time.minute * 60 + time.second;
}

export function isQuietHoursAt(
  instant: Date,
  start: string,
  end: string,
  timezone: string,
): boolean {
  if (!Number.isFinite(instant.getTime())) {
    throw new RangeError('Preview time must be a valid instant');
  }

  const startTime = parseLocalTime(start);
  const endTime = parseLocalTime(end);
  if (secondsSinceMidnight(startTime) === secondsSinceMidnight(endTime)) {
    throw new RangeError('Quiet-hour start and end must be different');
  }

  const localNow = getLocalDateTime(instant, timezone);
  for (const dayOffset of [-2, -1, 0]) {
    const startDate = addLocalDays(localNow, dayOffset);
    const endsNextDay =
      secondsSinceMidnight(endTime) <= secondsSinceMidnight(startTime);
    const endDate = addLocalDays(startDate, endsNextDay ? 1 : 0);
    const startInstant = resolveBoundary(
      { ...startDate, ...startTime },
      timezone,
    );
    const endInstant = resolveBoundary({ ...endDate, ...endTime }, timezone);

    if (instant.getTime() >= startInstant && instant.getTime() < endInstant) {
      return true;
    }
  }
  return false;
}

export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function isValidQuietTime(value: string): boolean {
  return /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.test(value);
}

export function areQuietTimesEqual(left: string, right: string): boolean {
  try {
    return (
      secondsSinceMidnight(parseLocalTime(left)) ===
      secondsSinceMidnight(parseLocalTime(right))
    );
  } catch {
    return false;
  }
}
