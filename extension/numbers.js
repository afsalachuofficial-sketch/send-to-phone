// Finds phone numbers in selected text and turns them into one clean format
// (+91XXXXXXXXXX for Indian numbers) that the phone's dialer understands.

const MAX_NUMBERS = 3;

function isValidLength(digits) {
  return digits.length >= 8 && digits.length <= 15;
}

// Turn one raw piece of text like "+91 75064-39739" or "07506439739" into "+917506439739".
export function normalizeNumber(raw) {
  const s = String(raw).trim();
  const hadPlus = s.startsWith("+");
  let d = s.replace(/\D/g, "");
  if (!d) return null;

  if (hadPlus) return isValidLength(d) ? "+" + d : null;

  // 00 91 ... style international prefix
  if (d.startsWith("00")) {
    d = d.slice(2);
    return isValidLength(d) ? "+" + d : null;
  }

  if (d.length === 10) return "+91" + d; // 7506439739
  if (d.length === 11 && d[0] === "0") return "+91" + d.slice(1); // 07506439739
  if (d.length === 12 && d.startsWith("91")) return "+" + d; // 917506439739

  // Unknown format (landline without code, foreign number without +, etc.):
  // send the digits as they are rather than guessing.
  if (d.length >= 10 && d.length <= 15) return d;
  return null;
}

// 2024-11-30, 30-11-2024, 30.11.24 are dates, not phone numbers.
const DATE_LIKE = /^(\d{4}[-.]\d{1,2}[-.]\d{1,2}|\d{1,2}[-.]\d{1,2}[-.]\d{2,4})$/;

// Used when one blob of text holds several Indian mobile numbers run together.
const INDIAN_MOBILE = /(?:(?:\+|00)?91[\s-]*)?0?[6-9]\d{4}[\s-]?\d{5}/g;

export function extractNumbers(text, max = MAX_NUMBERS) {
  if (!text) return [];
  const found = [];
  const seen = new Set();

  const add = (n) => {
    if (n && !seen.has(n)) {
      seen.add(n);
      found.push(n);
    }
  };

  // Numbers on separate lines or separated by , ; | / are handled one by one.
  const segments = String(text).split(/[\n\r,;|/]+/);

  for (const seg of segments) {
    const matches = seg.match(/\+?\(?\d[\d\s\-().]{5,}\d/g) || [];
    for (const m of matches) {
      if (DATE_LIKE.test(m.trim())) continue;
      const digitCount = m.replace(/\D/g, "").length;
      if (digitCount > 15) {
        // Probably two numbers with only spaces between them.
        for (const sub of m.match(INDIAN_MOBILE) || []) add(normalizeNumber(sub));
      } else {
        add(normalizeNumber(m));
      }
    }
  }

  return found.slice(0, max);
}

// "+917506439739" -> "+91 75064 39739" (for display only)
export function prettyNumber(n) {
  const m = /^\+91(\d{5})(\d{5})$/.exec(n);
  return m ? `+91 ${m[1]} ${m[2]}` : n;
}
