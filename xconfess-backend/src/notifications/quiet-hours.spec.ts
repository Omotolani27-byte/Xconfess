import { isQuietHoursAt, isValidTimezone } from './quiet-hours';

describe('quiet-hour local-time boundaries', () => {
  it('advances a skipped spring-forward boundary to the first valid local minute', () => {
    const start = '2025-03-09T06:59:00.000Z';
    const boundary = '2025-03-09T07:00:00.000Z';
    const end = '2025-03-09T08:00:00.000Z';

    expect(
      isQuietHoursAt(new Date(start), '02:30', '04:00', 'America/New_York'),
    ).toBe(false);
    expect(
      isQuietHoursAt(new Date(boundary), '02:30', '04:00', 'America/New_York'),
    ).toBe(true);
    expect(
      isQuietHoursAt(new Date(end), '02:30', '04:00', 'America/New_York'),
    ).toBe(false);
  });

  it('resolves repeated fall-back boundaries to their first occurrence', () => {
    expect(
      isQuietHoursAt(
        new Date('2025-11-02T05:40:00.000Z'),
        '01:30',
        '01:45',
        'America/New_York',
      ),
    ).toBe(true);
    expect(
      isQuietHoursAt(
        new Date('2025-11-02T06:10:00.000Z'),
        '01:30',
        '01:45',
        'America/New_York',
      ),
    ).toBe(false);
  });

  it('rejects invalid IANA time zones instead of silently using server time', () => {
    expect(isValidTimezone('Mars/Olympus')).toBe(false);
    expect(() =>
      isQuietHoursAt(
        new Date('2025-01-01T00:00:00.000Z'),
        '22:00',
        '08:00',
        'Mars/Olympus',
      ),
    ).toThrow();
  });
});
