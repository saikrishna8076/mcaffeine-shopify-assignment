const SENSITIVE_KEY_PATTERN = /(token|secret|password|authorization|hmac|accessToken|apiKey)/i;
const TOKEN_VALUE_PATTERN = /(shpat_|shpss_|shpca_|enc:v1:|Bearer\s+)[A-Za-z0-9._:-]+/gi;

function redact(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.replace(TOKEN_VALUE_PATTERN, '[REDACTED]');
  }
  if (Array.isArray(value)) {
    return value.map(redact);
  }
  if (typeof value === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      clean[k] = SENSITIVE_KEY_PATTERN.test(k) ? '[REDACTED]' : redact(v);
    }
    return clean;
  }
  return value;
}

function log(level, message, meta = {}) {
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...(Object.keys(meta).length ? { meta: redact(meta) } : {}),
  };
  const line = JSON.stringify(payload);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

module.exports = {
  info: (m, meta) => log('info', m, meta),
  warn: (m, meta) => log('warn', m, meta),
  error: (m, meta) => log('error', m, meta),
  redact,
};
