export function urlToBundledId(url: string): string {
  const bioMatch = url.match(/^\/assets\/biology\/(paper1|paper2)\/(.+)\.pdf$/i);
  if (bioMatch) {
    const pShort = bioMatch[1].toLowerCase() === 'paper1' ? 'p1' : 'p2';
    const cleanSlug = bioMatch[2].replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 64);
    return `bundled_bio_${pShort}_${cleanSlug}`;
  }
  const clean = url
    .replace(/^\/assets\/(?:biology\/(?:paper1|paper2)\/)?/i, '')
    .replace(/\.pdf$/i, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .slice(0, 64);
  return `bundled_${clean}`;
}
