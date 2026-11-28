const SENSITIVE_KEY_PATTERN = /(token|secret|password|authorization|hmac|accessToken|apiKey)/i;
const TOKEN_VALUE_PATTERN = /(shpat_|shpss_|shpca_|Bearer\s+)[A-Za-z0-9._-]+/gi;

function redactObject(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.replace(TOKEN_VALUE_PATTERN, '$1[REDACTED]');
  }
  if (Array.isArray(value)) {
    return value.map(redactObject);
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactObject(v);
      }
    }
    return out;
  }
  return value;
}

function log(level, message, meta = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...(Object.keys(meta).length ? { meta: redactObject(meta) } : {}),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

module.exports = {
  info: (msg, meta) => log('info', msg, meta),
  warn: (msg, meta) => log('warn', msg, meta),
  error: (msg, meta) => log('error', msg, meta),
  redactObject,
};
