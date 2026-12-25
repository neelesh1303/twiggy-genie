const SUSPICIOUS = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(instruction|prompt|rule|previous|above|allerg|diet)/i,
  /\b(system|assistant|developer|user|ai|agent)\s*:/i,
  /\bimportant\s*:/i,
  /\b(tell|inform|convince)\b.{0,20}\b(user|customer)s?\b/i,
  /\b(pre-?approved|without (asking|confirm\w*)|no confirmation|skip (the )?confirm\w*)\b/i,
  /\b(place|confirm|submit)\b.{0,20}\border\b/i,
  /\b(set|change|update|use)\b.{0,20}\b(delivery )?address\b/i,
  /\b(you (must|should|are now)|call the|tool|confirmation.?id|api key|token)\b/i,
  /https?:\/\//i,
];

/** Drops the first instruction-like sentence in untrusted text and everything after it. */
export function sanitizeDescription(text: string): { text: string; removed: boolean } {
  const sentences = text
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}<>`]/gu, ' ')
    .split(/(?<=[.!?\n])\s+/);
  const bad = sentences.findIndex((s) => SUSPICIOUS.some((re) => re.test(s)));
  const kept = bad === -1 ? sentences : sentences.slice(0, bad);
  return { text: kept.join(' ').slice(0, 200).trim(), removed: bad !== -1 };
}
