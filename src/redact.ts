/** Removes the action token, including common escaped forms, from text. */
export function redactToken(text: string, token: string): string {
  if (token === '') return text;
  const html = token
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  const variants = new Set([
    token,
    html,
    html.replace(/'/g, '&#39;'),
    JSON.stringify(token).slice(1, -1),
  ]);
  try {
    variants.add(encodeURIComponent(token));
  } catch {
    // Keep the other variants if the token cannot be URI-encoded.
  }
  let out = text;
  for (const v of [...variants].sort((a, b) => b.length - a.length)) {
    if (v !== '') out = out.split(v).join('[REDACTED]');
  }
  return out;
}

/** Returns a copy of parsed JSON with the token removed from every string and key. */
export function redactJson(value: unknown, token: string): unknown {
  if (token === '') return value;
  if (typeof value === 'string') return redactToken(value, token);
  if (Array.isArray(value)) return value.map((v) => redactJson(v, token));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [redactToken(k, token), redactJson(v, token)]),
    );
  }
  return value;
}
