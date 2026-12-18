const { normalizePhoto } = require('../users/users.photo');

async function listingFields(body, partial = false) {
  const invalid = message => { throw Object.assign(new Error(message), { status: 400 }); };
  const required = ['service_type_id', 'description', 'rate', 'rate_unit', 'latitude', 'longitude'];
  const allowed = [...required, 'photo_url', 'photo_data', 'status'];
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('Provide a JSON object.');
  const keys = Object.keys(body);
  if (!keys.length || keys.some(key => !allowed.includes(key))) invalid('Provide only listing fields; ownership cannot be changed.');
  if (!partial && (required.some(key => !Object.hasOwn(body, key)) || (!Object.hasOwn(body, 'photo_url') && !Object.hasOwn(body, 'photo_data')))) {
    invalid('Service type, description, rate, unit, photo and location are required.');
  }
  if (Object.hasOwn(body, 'photo_url') && Object.hasOwn(body, 'photo_data')) invalid('Provide either photo_url or photo_data.');
  const fields = {};
  for (const key of keys) {
    const value = body[key];
    if (key === 'service_type_id') {
      if (!Number.isInteger(value) || value < 1 || value > 2147483647) invalid('Invalid service type ID.');
    } else if (key === 'description') {
      if (typeof value !== 'string' || !value.trim() || value.trim().length > 5000) invalid('Description must contain 1–5000 characters.');
    } else if (key === 'rate') {
      if (!['string', 'number'].includes(typeof value) || !/^(0|[1-9]\d{0,7})(\.\d{1,2})?$/.test(String(value))) invalid('Rate must be between 0 and 99999999.99 with at most two decimal places.');
    } else if (key === 'rate_unit') {
      if (!['hour', 'day'].includes(value)) invalid('Rate unit must be hour or day.');
    } else if (key === 'latitude' || key === 'longitude') {
      const max = key === 'latitude' ? 90 : 180;
      if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > max) invalid(`Invalid ${key}.`);
    } else if (key === 'status') {
      if (!['draft', 'published', 'removed'].includes(value) || (!partial && value === 'removed')) invalid('Invalid listing status.');
    } else if (key === 'photo_data' || (typeof value === 'string' && value.startsWith('data:'))) {
      fields.photo_url = await normalizePhoto(value);
      continue;
    } else if (key === 'photo_url') {
      let url;
      try { url = new URL(value); } catch { invalid('Provide a valid HTTPS photo URL.'); }
      if (typeof value !== 'string' || value.length > 2048 || url.protocol !== 'https:' || url.username || url.password) invalid('Provide a valid HTTPS photo URL.');
      fields.photo_url = url.href;
      continue;
    }
    fields[key] = key === 'description' ? value.trim() : value;
  }
  if (!partial && !Object.hasOwn(fields, 'status')) fields.status = 'draft';
  return fields;
}

module.exports = { listingFields };
