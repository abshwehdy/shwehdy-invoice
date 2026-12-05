// Amount in words, English and Arabic (تفقيط).
import { decimalsOf, round, num } from "./calc.js";

const CUR_WORDS = {
  LYD: { en: ["Libyan Dinar", "Libyan Dinars"], enSub: ["dirham", "dirhams"],
         ar: { one: "دينار ليبي", two: "ديناران ليبيان", pl: "دنانير ليبية", acc: "ديناراً ليبياً" },
         arSub: { one: "درهم", two: "درهمان", pl: "دراهم", acc: "درهماً" } },
  USD: { en: ["US Dollar", "US Dollars"], enSub: ["cent", "cents"],
         ar: { one: "دولار أمريكي", two: "دولاران أمريكيان", pl: "دولارات أمريكية", acc: "دولاراً أمريكياً" },
         arSub: { one: "سنت", two: "سنتان", pl: "سنتات", acc: "سنتاً" } },
  EUR: { en: ["Euro", "Euros"], enSub: ["cent", "cents"],
         ar: { one: "يورو", two: "يورو", pl: "يورو", acc: "يورو" },
         arSub: { one: "سنت", two: "سنتان", pl: "سنتات", acc: "سنتاً" } },
  GBP: { en: ["Pound Sterling", "Pounds Sterling"], enSub: ["penny", "pence"],
         ar: { one: "جنيه إسترليني", two: "جنيهان إسترلينيان", pl: "جنيهات إسترلينية", acc: "جنيهاً إسترلينياً" },
         arSub: { one: "بنس", two: "بنسان", pl: "بنسات", acc: "بنساً" } },
  AED: { en: ["UAE Dirham", "UAE Dirhams"], enSub: ["fils", "fils"],
         ar: { one: "درهم إماراتي", two: "درهمان إماراتيان", pl: "دراهم إماراتية", acc: "درهماً إماراتياً" },
         arSub: { one: "فلس", two: "فلسان", pl: "فلوس", acc: "فلساً" } },
  TND: { en: ["Tunisian Dinar", "Tunisian Dinars"], enSub: ["millime", "millimes"],
         ar: { one: "دينار تونسي", two: "ديناران تونسيان", pl: "دنانير تونسية", acc: "ديناراً تونسياً" },
         arSub: { one: "مليم", two: "مليمان", pl: "مليمات", acc: "مليماً" } },
  EGP: { en: ["Egyptian Pound", "Egyptian Pounds"], enSub: ["piastre", "piastres"],
         ar: { one: "جنيه مصري", two: "جنيهان مصريان", pl: "جنيهات مصرية", acc: "جنيهاً مصرياً" },
         arSub: { one: "قرش", two: "قرشان", pl: "قروش", acc: "قرشاً" } },
};

/* ---------------- English ---------------- */
const EN_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const EN_SCALES = ["", "thousand", "million", "billion"];

function en999(n) {
  const h = Math.floor(n / 100), r = n % 100, out = [];
  if (h) out.push(EN_ONES[h] + " hundred");
  if (r) {
    if (r < 20) out.push(EN_ONES[r]);
    else out.push(EN_TENS[Math.floor(r / 10)] + (r % 10 ? "-" + EN_ONES[r % 10] : ""));
  }
  return out.join(" and ");
}

export function enNumber(n) {
  n = Math.floor(Math.abs(n));
  if (n === 0) return "zero";
  const parts = [];
  for (let i = 0; n > 0 && i < EN_SCALES.length; i++) {
    const g = n % 1000;
    if (g) parts.unshift(en999(g) + (EN_SCALES[i] ? " " + EN_SCALES[i] : ""));
    n = Math.floor(n / 1000);
  }
  return parts.join(" ");
}

/* ---------------- Arabic ---------------- */
const AR_ONES = ["", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة"];
const AR_TENS = ["", "عشرة", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];
const AR_HUNDREDS = ["", "مائة", "مائتان", "ثلاثمائة", "أربعمائة", "خمسمائة", "ستمائة", "سبعمائة", "ثمانمائة", "تسعمائة"];
const AR_SCALES = [
  null,
  { one: "ألف", two: "ألفان", pl: "آلاف", sg: "ألف" },
  { one: "مليون", two: "مليونان", pl: "ملايين", sg: "مليون" },
  { one: "مليار", two: "ملياران", pl: "مليارات", sg: "مليار" },
];

function ar99(n) {
  if (n < 10) return AR_ONES[n];
  if (n === 10) return "عشرة";
  if (n === 11) return "أحد عشر";
  if (n === 12) return "اثنا عشر";
  if (n < 20) return AR_ONES[n - 10] + " عشر";
  const u = n % 10, t = Math.floor(n / 10);
  return u ? AR_ONES[u] + " و" + AR_TENS[t] : AR_TENS[t];
}

function ar999(n) {
  const h = Math.floor(n / 100), r = n % 100, out = [];
  if (h) out.push(AR_HUNDREDS[h]);
  if (r) out.push(ar99(r));
  return out.join(" و");
}

export function arNumber(n) {
  n = Math.floor(Math.abs(n));
  if (n === 0) return "صفر";
  const parts = [];
  for (let i = 0; n > 0 && i < AR_SCALES.length; i++) {
    const g = n % 1000;
    if (g) {
      const s = AR_SCALES[i];
      if (!s) parts.unshift(ar999(g));
      else if (g === 1) parts.unshift(s.one);
      else if (g === 2) parts.unshift(s.two);
      else if (g <= 10) parts.unshift(ar999(g) + " " + s.pl);
      else parts.unshift(ar999(g) + " " + s.sg);
    }
    n = Math.floor(n / 1000);
  }
  return parts.join(" و");
}

/** number + counted noun with Arabic agreement rules */
function arCounted(n, f) {
  if (n === 1) return f.one + " واحد";
  if (n === 2) return f.two;
  const r = n % 100;
  const noun = r >= 3 && r <= 10 ? f.pl : r >= 11 && r <= 99 ? f.acc : f.one;
  return arNumber(n) + " " + noun;
}

function split(amount, cur) {
  const d = decimalsOf(cur);
  const v = Math.abs(round(num(amount), d));
  const major = Math.floor(v);
  const minor = Math.round((v - major) * Math.pow(10, d));
  return { major, minor };
}

export function amountInWords(amount, cur, lang) {
  const w = CUR_WORDS[cur];
  const { major, minor } = split(amount, cur);
  if (lang === "ar") {
    if (!w) return "فقط " + arNumber(major) + " " + cur + " لا غير";
    let s = "فقط " + (major === 0 ? "صفر " + w.ar.one : arCounted(major, w.ar));
    if (minor) s += " و" + arCounted(minor, w.arSub);
    return s + " لا غير";
  }
  const names = w ? w.en : [cur, cur];
  const subs = w ? w.enSub : ["", ""];
  let s = enNumber(major) + " " + (major === 1 ? names[0] : names[1]);
  if (minor) s += " and " + enNumber(minor) + " " + (minor === 1 ? subs[0] : subs[1]);
  s += " only";
  return s.charAt(0).toUpperCase() + s.slice(1);
}
