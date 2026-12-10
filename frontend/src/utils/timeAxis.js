// Time axis labels that fit the span of the data:
// within a day show the time, within a few days show day and time,
// for longer spans show the date only (3 months of hourly data).
const DAY = 24 * 60 * 60 * 1000;

export function timeSpan(rows, key = 'created_at') {
  if (!Array.isArray(rows) || rows.length < 2) return 0;
  const first = new Date(rows[0]?.[key]).getTime();
  const last = new Date(rows[rows.length - 1]?.[key]).getTime();
  return Number.isFinite(first) && Number.isFinite(last) ? Math.abs(last - first) : 0;
}

export function formatAxisTime(timestamp, span) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  if (span > 3 * DAY) {
    return date.toLocaleDateString([], { day: 'numeric', month: 'short' });
  }
  if (span > DAY) {
    return date.toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric' });
  }
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const makeAxisFormatter = (rows) => {
  const span = timeSpan(rows);
  return (timestamp) => formatAxisTime(timestamp, span);
};
