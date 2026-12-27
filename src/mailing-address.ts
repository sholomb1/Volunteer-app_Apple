/**
 * Nov 23 client ("It needs to do the lines correctly" / "Why is it showing these names by not complete address?"):
 * one reader for a typed mailing address, however it was typed:
 *   "3 Allan dr Monsey ny 10952", "51 Bluefield Drive, Spring Valley, NY, USA", "6 Oak Glen Rd. Monsey N,Y, 10952"
 * → street "3 Allan Dr", town "Monsey", state "NY", zip "10952".
 * Used by the mailing labels (2 lines: street / "Town, NY 10952") and by "Missing full address".
 * The server has the same copy (vp-api src/address-ask.ts): keep them the same.
 */
const TOWNS = ['Spring Valley', 'Chestnut Ridge', 'Wesley Hills', 'New Hempstead', 'New City', 'New Square', 'Pearl River',
  'Valley Cottage', 'Stony Point', 'West Nyack', 'Monsey', 'Airmont', 'Pomona', 'Suffern', 'Nanuet', 'Kaser', 'Montebello',
  'Hillcrest', 'Viola', 'Tallman', 'Nyack', 'Haverstraw', 'Congers', 'Orangeburg', 'Tappan', 'Thiells', 'Sloatsburg',
  'Garnerville', 'Tarrytown', 'Ramapo', 'Brooklyn', 'Lakewood', 'Fallsburg', 'South Fallsburg', 'Woodridge', 'Monroe', 'Kiryas Joel'];
const SUFFIX = /^(st|street|ave|avenue|rd|road|dr|drive|ln|lane|ct|court|ter|terrace|pl|place|blvd|way|cir|circle|oval|trl|trail|pkwy|hwy|path|run|row|loop|sq)\.?$/i;
const UNIT = /^(#\s*\w+|apt\.?\s*\w+|unit\s*\w+|suite\s*\w+|\d+[a-z]?)$/i;
/** Words typed all in small letters get a capital: "3 allan dr" → "3 Allan Dr". Capitals stay as typed. */
const cap = (s: string) => s.replace(/\b([a-z])([a-z]*)\b/g, (_m, a: string, b: string) => a.toUpperCase() + b);
const trimEnd = (s: string) => s.replace(/[\s,.]+$/, '').replace(/[\s,]+$/, '');

export type MailingAddress = { street: string; town: string; state: string; zip: string };

export function parseAddress(addr: unknown): MailingAddress {
  let t = String(addr ?? '').replace(/\s+/g, ' ').trim()
    .replace(/\bN\s*,\s*Y\b\.?/gi, 'NY').replace(/\bN\.Y\.?/gi, 'NY')
    .replace(/[\s,]*\b(usa|united states)\.?$/i, '').replace(/[\s,]+$/, '');
  let zip = '';
  let m = t.match(/[\s,]+(\d{5})(-\d{4})?$/);
  if (m && /[A-Za-z]/.test(t.slice(0, m.index))) { zip = m[1]! + (m[2] ?? ''); t = t.slice(0, m.index).replace(/[\s,]+$/, ''); }
  let state = '';
  m = t.match(/[\s,]+(ny|nj|new york|new jersey)\.?$/i) ?? t.match(/,\s*(n)$/i)
    ?? (zip ? t.match(/[\s,]+([A-Z]{2})$/) : null) ?? t.match(/,\s*([A-Z]{2})$/);
  if (m) {
    const w = m[1]!.toLowerCase();
    state = w === 'n' || w === 'new york' ? 'NY' : w === 'new jersey' ? 'NJ' : m[1]!.toUpperCase();
    t = t.slice(0, m.index).replace(/[\s,]+$/, '');
  }

  let street = t, town = '';
  const parts = t.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    street = parts[0]!;
    let i = 1;
    while (i < parts.length && UNIT.test(parts[i]!)) street += ` ${parts[i++]}`; // "4 Northgate Dr, 201"
    town = parts.slice(i).join(', ');
  }
  if (!town) {
    const low = street.toLowerCase();
    const hit = [...TOWNS].sort((a, b) => b.length - a.length).find((x) => low.endsWith(' ' + x.toLowerCase()));
    if (hit) { town = hit; street = street.slice(0, street.length - hit.length); }
    else if (state || zip) {
      // split after the last street word: "109 Route 306 Monsey" / "461 Saddle River Rd Airmont"
      const w = street.split(' ');
      let k = -1;
      for (let j = 1; j < w.length - 1; j++) if (SUFFIX.test(w[j]!) || (/^(route|rt)$/i.test(w[j - 1]!) && /^\d+$/.test(w[j]!))) k = j;
      if (k > 0) {
        while (k + 1 < w.length - 1 && UNIT.test(w[k + 1]!)) k++;
        town = w.slice(k + 1).join(' '); street = w.slice(0, k + 1).join(' ');
      }
    }
  }
  return { street: cap(trimEnd(street)), town: cap(trimEnd(town)), state, zip };
}

/** Full = house number + street, town, state and 5-digit ZIP. */
export function isFullAddress(addr: unknown): boolean {
  const p = parseAddress(addr);
  return /^\d+[A-Za-z]?\s+\S/.test(p.street) && !!p.town && !!p.state && !!p.zip;
}

/** Label lines: ["3 Allan Dr", "Monsey, NY 10952"]. */
export function addressLines(addr: unknown): string[] {
  const p = parseAddress(addr);
  if (!p.street && !p.town) return [];
  const tail = [p.state, p.zip].filter(Boolean).join(' ');
  const line2 = p.town && p.state ? `${p.town}, ${tail}` : [p.town, tail].filter(Boolean).join(' ');
  return [p.street, line2].filter(Boolean);
}

/** One line for saving: "3 Allan Dr, Monsey, NY 10952". */
export function addressOneLine(addr: unknown): string {
  return addressLines(addr).join(', ');
}
