function invalid(message) {
  return Object.assign(new Error(message), { status: 400 });
}

// Require an explicit offset and reject dates JS would silently normalize (Feb 30).
function timestamp(value) {
  if (typeof value !== 'string') throw invalid('Use ISO timestamps with an explicit timezone.');
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) throw invalid('Use ISO timestamps with an explicit timezone.');
  const [, year, month, day, hour, minute, second, , zone] = match;
  const days = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  if (+year < 1000 || +month < 1 || +month > 12 || +day < 1 || +day > days
      || +hour > 23 || +minute > 59 || +second > 59
      || (zone !== 'Z' && (+zone.slice(1, 3) > 23 || +zone.slice(4) > 59))) {
    throw invalid('Invalid timestamp.');
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw invalid('Invalid timestamp.');
  return date.toISOString();
}

function periodFields(body, withKind = true) {
  const keys = withKind ? ['starts_at', 'ends_at', 'kind'] : ['starts_at', 'ends_at'];
  if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).some(key => !keys.includes(key))
      || keys.some(key => !Object.hasOwn(body, key))) throw invalid(`Provide only ${keys.join(', ')}.`);
  const starts_at = timestamp(body.starts_at);
  const ends_at = timestamp(body.ends_at);
  if (Date.parse(starts_at) >= Date.parse(ends_at)) throw invalid('Start must be before end.');
  if (withKind && !['available', 'blocked'].includes(body.kind)) throw invalid('Kind must be available or blocked.');
  return { starts_at, ends_at, ...(withKind ? { kind: body.kind } : {}) };
}

function readRange(query) {
  if (!query || Object.keys(query).some(key => !['from', 'to'].includes(key))) throw invalid('Provide only from and to.');
  const period = periodFields({ starts_at: query.from, ends_at: query.to }, false);
  if (Date.parse(period.ends_at) - Date.parse(period.starts_at) > 366 * 86400000) {
    throw invalid('Read at most 366 days at a time.');
  }
  return period;
}

function scheduleFields(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).length !== 1 || !Array.isArray(body.periods) || body.periods.length > 500) {
    throw invalid('Provide periods: an array of at most 500 availability periods.');
  }
  const periods = body.periods.map(period => periodFields(period));
  for (const kind of ['available', 'blocked']) {
    const sorted = periods.filter(p => p.kind === kind).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
    for (let index = 1; index < sorted.length; index++) {
      if (Date.parse(sorted[index].starts_at) < Date.parse(sorted[index - 1].ends_at)) {
        throw Object.assign(new Error('Periods of the same kind must not overlap.'), { status: 409 });
      }
    }
  }
  return periods;
}

// Half-open intervals: touching endpoints do not overlap. Adjacent available
// windows provide continuous coverage; any intersecting block takes precedence.
// This is an availability predicate, not booking authorization or a reservation.
function isIntervalAvailable(periods, startsAt, endsAt) {
  const start = Date.parse(startsAt);
  const end = Date.parse(endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return false;
  if (periods.some(p => p.kind === 'blocked' && Date.parse(p.starts_at) < end && Date.parse(p.ends_at) > start)) return false;
  let coveredUntil = start;
  const available = periods.filter(p => p.kind === 'available').sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  for (const period of available) {
    const from = Date.parse(period.starts_at);
    const to = Date.parse(period.ends_at);
    if (to <= coveredUntil) continue;
    if (from > coveredUntil) return false;
    coveredUntil = to;
    if (coveredUntil >= end) return true;
  }
  return false;
}

module.exports = { periodFields, readRange, scheduleFields, isIntervalAvailable };
