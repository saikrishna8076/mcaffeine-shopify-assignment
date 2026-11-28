const IST_TIMEZONE = 'Asia/Kolkata';

const istFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST_TIMEZONE,
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

function formatUtcToIst(utcInput) {
  if (!utcInput) return null;
  const date = utcInput instanceof Date ? utcInput : new Date(utcInput);
  if (Number.isNaN(date.getTime())) return null;
  return `${istFormatter.format(date)} IST`;
}

function getIstStartOfTodayUtc(referenceDate = new Date()) {
  // IST is fixed UTC+05:30 (no DST)
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(referenceDate.getTime() + istOffsetMs);
  const istMidnightUtc = Date.UTC(
    istNow.getUTCFullYear(),
    istNow.getUTCMonth(),
    istNow.getUTCDate(),
    0,
    0,
    0,
    0
  );
  return new Date(istMidnightUtc - istOffsetMs);
}

module.exports = {
  IST_TIMEZONE,
  formatUtcToIst,
  getIstStartOfTodayUtc,
};
