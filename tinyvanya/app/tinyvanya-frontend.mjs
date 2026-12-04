// Tiny Vanya Russian front end for the browser: a line-for-line port of the "espeak-ru-dialogs-v2" path of
// src/tiny_vanya/text.py (phonemize without accent_text) and src/tiny_vanya/segments.py, on top of
// eSpeak NG 1.52.0 compiled to WebAssembly (web/espeak/tv-espeak.mjs) and called the way phonemizer's
// EspeakBackend calls it. tests/web/parity.mjs checks it against Python token for token.

const SEPARATOR = "_";
const PAD = "<pad>", BOS = "<bos>", EOS = "<eos>", SP = "<sp>", UNK = "<unk>";
const PUNCTUATION = [",", ".", "?", "!", ";", ":", '"', "'", "(", ")", "—", "…"];
const CONSONANTS = ("p b t d k ɡ f v s z ʃ ʒ x m n r l ɭ j ts tʃ dʒ ɕ " +
  "pʲ bʲ tʲ dʲ kʲ ɡʲ fʲ vʲ sʲ nʲ mʲ rʲ ɭʲ xʲ tʃʲ dʒʲ tsʲ ʒʲ ʂ ʐ tɕ ʑ h θ ð ŋ ɹ w").split(" ");
const VOWELS = ['u"', "ɪ^", ..."a ɑ ɐ ə ɛ e i ɪ y ɨ o ɔ ɵ u ʊ ʌ ja ju æ iː uː eɪ aɪ ɔɪ aʊ oʊ əʊ ɑː ɜː ɚ".split(" ")];
const PHONES = [...CONSONANTS, ...VOWELS];
export const SYMBOLS = [PAD, BOS, EOS, SP, UNK, ...PUNCTUATION, ...PHONES];
const SYMBOL_TO_ID = new Map(SYMBOLS.map((s, i) => [s, i]));
const PHONE_SET = new Set(PHONES);
const VOWEL_SET = new Set(VOWELS);
const FALLBACK = {
  "g": ["ɡ"], "lʲ": ["ɭʲ"], "zʲ": ["z"], "ɫ": ["ɭ"], "ɕː": ["ɕ"],
  "t͡s": ["ts"], "t͡ʃ": ["tʃ"], "t͡ɕ": ["tɕ"], "d͡ʒ": ["dʒ"],
  "jɑ": ["ja"], "je": ["j", "e"], "jɛ": ["j", "ɛ"], "jɪ": ["j", "ɪ"],
  "ji": ["j", "i"], "jo": ["j", "o"], "jɵ": ["j", "ɵ"], "jʊ": ["j", "ʊ"],
  "oː": ["o"], "ɔː": ["ɔ"], "aː": ["ɑː"], "eː": ["e"], "ᵻ": ["ɪ"],
};
const QUOTES = { "«": '"', "»": '"', "„": '"', "“": '"', "”": '"', "’": "'", "–": "—", "―": "—", "[": "(", "]": ")", "{": "(", "}": ")" };
const PUNCT_SET = new Set(PUNCTUATION);
const STRESS = { "ˈ": 1, "ˌ": 2 };
const RU_VOWELS = "аеёиоуыэюя";
const isRuVowel = (c) => RU_VOWELS.includes(c);
const MARKED_VOWEL = /\+(?=[аеёиоуыэюя])/giu;
const ACUTE = /([аеёиоуыэюя])́/giu;
const V2_WORD = () => /(?:\+?[а-яёa-z](?:́)?)+(?:-(?:\+?[а-яёa-z](?:́)?)+)*|[0-9]+/giu;
const V2_SUFFIXES = new Set(["то", "нибудь", "либо"]);
const DASH_CONJUNCTIONS = new Set(["а", "и", "но", "да", "или", "же"]);
// phonemizer.punctuation default marks, removed before eSpeak sees a line
const PHONEMIZER_MARKS = /(\s*[;:,.!?¡¿—…"«»“”(){}\[\]]+\s*)+/gu;
const CF = /\p{Cf}/u;

// Phones of English and other foreign words that never occur in the training corpus -> nearest learned phones
// (text.py _SPEAKABLE); the stress stays on the first vowel of the replacement.
const SPEAKABLE = {
  "eɪ": ["ɛ", "j"], "aɪ": ["a", "j"], "ɔɪ": ["o", "j"], "aʊ": ["a", "u"], "oʊ": ["o", "u"], "əʊ": ["o", "u"],
  "iː": ["i"], "uː": ["u"], "ɑː": ["ɑ"], "ɜː": ["ɵ"], "ɚ": ["ʌ", "r"], "æ": ["ɛ"], "ʊ": ["u"],
  "ɔ": ["o"], "ɐ": ["ʌ"], "ɨ": ["y"], "l": ["ɭ"], "tʃ": ["tʃʲ"], "dʒ": ["d", "ʒ"], "dʒʲ": ["d", "ʒ"],
  "xʲ": ["x"], "tsʲ": ["ts"], "ʒʲ": ["ʒ"], "ʂ": ["ʃ"], "ʐ": ["ʒ"], "tɕ": ["tʃʲ"], "h": ["x"],
  "θ": ["s"], "ð": ["z"], "ŋ": ["n", "ɡ"], "ɹ": ["r"], "w": ["v"],
  // English phones eSpeak emits outside the model's inventory (text.py, 28.11).
  "ɒ": ["o"], "əl": ["ʌ", "ɭ"], "iə": ["i", "ʌ"], "eə": ["ɛ", "ʌ"], "aɪə": ["a", "j", "ʌ"], "ʊə": ["u", "ʌ"], "iːː": ["i"],
};
function speakable(mapped, carrier) {
  const out = []; let at = 0;
  mapped.forEach((phone, i) => {
    const rep = SPEAKABLE[phone] || [phone];
    if (i === carrier) { const k = rep.findIndex((p) => VOWEL_SET.has(p)); at = out.length + (k < 0 ? 0 : k); }
    out.push(...rep);
  });
  return [out, at];
}

// Currency signs before or after an amount (text.py _v2_spoken_currency): "$906 тысяч" -> "906 тысяч долларов".
const CURRENCY = { "$": ["доллар", "доллара", "долларов"], "€": ["евро", "евро", "евро"], "£": ["фунт", "фунта", "фунтов"], "₽": ["рубль", "рубля", "рублей"] };
const MULTIPLIER = { "тыс": ["тысяча", "тысячи", "тысяч"], "млн": ["миллион", "миллиона", "миллионов"], "млрд": ["миллиард", "миллиарда", "миллиардов"] };
const AMOUNT = String.raw`(\d+(?:[  ]\d{3})*(?:[.,]\d+)?)`;
const SCALE = String.raw`(?:\s+(тыс\.?|тысяч[аи]?|млн\.?|миллион(?:а|ов)?|млрд\.?|миллиард(?:а|ов)?))?`;
const CURRENCY_BEFORE = new RegExp(String.raw`([$€£₽])\s?` + AMOUNT + SCALE + String.raw`(?![\p{L}\p{N}_])`, "gu");
const CURRENCY_AFTER = new RegExp(AMOUNT + SCALE + String.raw`\s?([$€£₽])`, "gu");
function plural(number, forms) {
  if (/[.,]/u.test(number)) return forms[1];
  const n = Number(number.replace(/\D/gu, "") || 0);
  if (n % 10 === 1 && n % 100 !== 11) return forms[0];
  if (n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14)) return forms[1];
  return forms[2];
}
function spokenAmount(number, scale, sign) {
  number = number.replace(/[  ]/gu, "");
  const words = [number];
  if (scale) {
    const key = scale.replace(/\.+$/u, "").toLowerCase();
    const forms = MULTIPLIER[key] || MULTIPLIER[["тыс", "млн", "млрд"].find((k) => MULTIPLIER[k][2].startsWith(key.slice(0, 4)))];
    words.push(plural(number, forms), CURRENCY[sign][2]);
  } else words.push(plural(number, CURRENCY[sign]));
  return words.join(" ");
}
export function spokenCurrency(text) {
  text = text.replace(CURRENCY_BEFORE, (_, sign, number, scale) => spokenAmount(number, scale, sign));
  return text.replace(CURRENCY_AFTER, (_, number, scale, sign) => spokenAmount(number, scale, sign));
}

// ---- Numbers with their case (text.py _v2_spoken_numbers; num2words ru, inanimate) ----
const CARD = {   // nominative, genitive, dative, prepositional
  1: ["один", "одного", "одному", "одном"], 2: ["два", "двух", "двум", "двух"], 3: ["три", "трёх", "трём", "трёх"],
  4: ["четыре", "четырёх", "четырём", "четырёх"], 5: ["пять", "пяти", "пяти", "пяти"], 6: ["шесть", "шести", "шести", "шести"],
  7: ["семь", "семи", "семи", "семи"], 8: ["восемь", "восьми", "восьми", "восьми"], 9: ["девять", "девяти", "девяти", "девяти"],
  10: ["десять", "десяти", "десяти", "десяти"], 11: ["одиннадцать", "одиннадцати", "одиннадцати", "одиннадцати"],
  12: ["двенадцать", "двенадцати", "двенадцати", "двенадцати"], 13: ["тринадцать", "тринадцати", "тринадцати", "тринадцати"],
  14: ["четырнадцать", "четырнадцати", "четырнадцати", "четырнадцати"], 15: ["пятнадцать", "пятнадцати", "пятнадцати", "пятнадцати"],
  16: ["шестнадцать", "шестнадцати", "шестнадцати", "шестнадцати"], 17: ["семнадцать", "семнадцати", "семнадцати", "семнадцати"],
  18: ["восемнадцать", "восемнадцати", "восемнадцати", "восемнадцати"], 19: ["девятнадцать", "девятнадцати", "девятнадцати", "девятнадцати"],
  20: ["двадцать", "двадцати", "двадцати", "двадцати"], 30: ["тридцать", "тридцати", "тридцати", "тридцати"],
  40: ["сорок", "сорока", "сорока", "сорока"], 50: ["пятьдесят", "пятидесяти", "пятидесяти", "пятидесяти"],
  60: ["шестьдесят", "шестидесяти", "шестидесяти", "шестидесяти"], 70: ["семьдесят", "семидесяти", "семидесяти", "семидесяти"],
  80: ["восемьдесят", "восьмидесяти", "восьмидесяти", "восьмидесяти"], 90: ["девяносто", "девяноста", "девяноста", "девяноста"],
  100: ["сто", "ста", "ста", "ста"], 200: ["двести", "двухсот", "двумстам", "двухстах"], 300: ["триста", "трёхсот", "трёмстам", "трёхстах"],
  400: ["четыреста", "четырёхсот", "четырёмстам", "четырёхстах"], 500: ["пятьсот", "пятисот", "пятистам", "пятистах"],
  600: ["шестьсот", "шестисот", "шестистам", "шестистах"], 700: ["семьсот", "семисот", "семистам", "семистах"],
  800: ["восемьсот", "восьмисот", "восьмистам", "восьмистах"], 900: ["девятьсот", "девятисот", "девятистам", "девятистах"],
};
const FEM = { 1: ["одна", "одной", "одной", "одной"], 2: ["две", "двух", "двум", "двух"] };
const CASE_INDEX = { nominative: 0, genitive: 1, dative: 2, prepositional: 3 };
const THOUSAND = { one: ["тысяча", "тысячи", "тысяче", "тысяче"], few: ["тысячи", "тысяч", "тысячам", "тысячах"], many: ["тысяч", "тысяч", "тысячам", "тысячах"] };

function below1000(n, c, feminine = false) {
  const out = [];
  const h = Math.floor(n / 100) * 100, rest = n % 100;
  if (h) out.push(CARD[h][c]);
  if (rest >= 10 && rest < 20) out.push(CARD[rest][c]);
  else {
    const t = Math.floor(rest / 10) * 10, u = rest % 10;
    if (t) out.push(CARD[t][c]);
    if (u) out.push((feminine && FEM[u] ? FEM[u] : CARD[u])[c]);
  }
  return out;
}

function cardinal(n, caseName) {
  const c = CASE_INDEX[caseName];
  if (n === 0) return ["ноль", "ноля", "нолю", "ноле"][c];
  const thousands = Math.floor(n / 1000), rest = n % 1000, out = [];
  if (thousands) {
    if (!(thousands === 1 && c === 0)) out.push(...below1000(thousands, c, true));   // «тысяча», but «одной тысячи»
    const last = thousands % 100 >= 11 && thousands % 100 <= 19 ? 5 : thousands % 10;
    const form = last === 1 ? "one" : last >= 2 && last <= 4 ? "few" : "many";
    // nominative "две тысячи", oblique "двух тысяч": num2words takes the plural form in the oblique cases after 2-4
    out.push(c === 0 ? THOUSAND[form][0] : form === "one" ? THOUSAND.one[c] : THOUSAND.many[c]);
  }
  if (rest) out.push(...below1000(rest, c));
  return out.join(" ");
}

const ORD_STEM = {   // stem, nominative masculine ending
  1: ["перв", "ый"], 2: ["втор", "ой"], 3: ["трет", "ий"], 4: ["четвёрт", "ый"], 5: ["пят", "ый"], 6: ["шест", "ой"], 7: ["седьм", "ой"],
  8: ["восьм", "ой"], 9: ["девят", "ый"], 10: ["десят", "ый"], 11: ["одиннадцат", "ый"], 12: ["двенадцат", "ый"], 13: ["тринадцат", "ый"],
  14: ["четырнадцат", "ый"], 15: ["пятнадцат", "ый"], 16: ["шестнадцат", "ый"], 17: ["семнадцат", "ый"], 18: ["восемнадцат", "ый"],
  19: ["девятнадцат", "ый"], 20: ["двадцат", "ый"], 30: ["тридцат", "ый"], 40: ["сороков", "ой"], 50: ["пятидесят", "ый"],
  60: ["шестидесят", "ый"], 70: ["семидесят", "ый"], 80: ["восьмидесят", "ый"], 90: ["девяност", "ый"], 100: ["сот", "ый"],
  200: ["двухсот", "ый"], 300: ["трёхсот", "ый"], 400: ["четырёхсот", "ый"], 500: ["пятисот", "ый"], 600: ["шестисот", "ый"],
  700: ["семисот", "ый"], 800: ["восьмисот", "ый"], 900: ["девятисот", "ый"],
};

function ordinalWord([stem, nominative], caseName, gender) {
  const soft = nominative === "ий";
  if (caseName === "genitive") return stem + (soft ? "ьего" : "ого");
  if (caseName === "dative") return stem + (soft ? "ьему" : "ому");
  if (caseName === "prepositional") return stem + (soft ? "ьем" : "ом");
  if (gender === "n") return stem + (soft ? "ье" : "ое");          // nominative / inanimate accusative
  return stem + nominative;
}

function ordinal(n, caseName, gender = "m") {
  const thousands = Math.floor(n / 1000), rest = n % 1000;
  if (!rest && thousands) {                       // 2000 → двухтысячный: the thousands fuse into one word
    const prefix = thousands === 1 ? "" : cardinal(thousands, "genitive").replace(/\s+/gu, "").replace(/^одной$/u, "");
    return ordinalWord([prefix + "тысячн", "ый"], caseName, gender);
  }
  const words = thousands ? [cardinal(thousands * 1000, "nominative")] : [];
  const h = Math.floor(rest / 100) * 100, r = rest % 100;
  const parts = [];
  if (h) parts.push(h);
  if (r >= 10 && r < 20) parts.push(r);
  else { if (Math.floor(r / 10)) parts.push(Math.floor(r / 10) * 10); if (r % 10) parts.push(r % 10); }
  const last = parts.pop();
  for (const p of parts) words.push(CARD[p][0]);
  words.push(ordinalWord(ORD_STEM[last], caseName, gender));
  return words.join(" ");
}

const MONTHS = "января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря";
const DATE = new RegExp(String.raw`(?<![\p{L}\p{N}_.,:])(?:(?<prep>[Кк]|[Нн]а|[Пп]о)\s+)?(?<day>\d{1,2})\s+(?<month>` + MONTHS +
  String.raw`)(?:\s+(?<year>\d{3,4})\s*(?<unit>года|г\.))?(?![\p{L}\p{N}_])`, "gu");
const YEAR = new RegExp(String.raw`(?<![\p{L}\p{N}_.,:])(?:(?<prep>[Вв]|[Кк]|[Сс]|[Дд]о|[Оо]т|[Пп]осле|[Оо]коло|[Нн]ачиная\s+с)\s+)?(?<year>\d{3,4})\s*` +
  String.raw`(?<unit>году|года|год|г\.)(?![\p{L}\p{N}_])`, "gu");
const GOVERNED = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?<prep>[Сс]о?|[Оо]т|[Дд]о|[Оо]коло|[Бб]олее|[Мм]енее|[Пп]осле|[Бб]ез|[Ии]з|[Кк]роме|[Дд]ля|[Уу]|` +
  String.raw`[Кк]о?|[Оо]|[Оо]б)\s+(?<number>\d{1,3}(?:[  ]\d{3})+|\d{1,6})(?![\d.,:]\d|[\p{L}\p{N}_]|\s*(?:` + MONTHS + String.raw`|году|года|год|г\.))`, "gu");
const GOVERNED_CASE = { "с": "genitive", "со": "genitive", "от": "genitive", "до": "genitive", "около": "genitive", "более": "genitive",
  "менее": "genitive", "после": "genitive", "без": "genitive", "из": "genitive", "кроме": "genitive", "для": "genitive", "у": "genitive",
  "к": "dative", "ко": "dative", "о": "prepositional", "об": "prepositional" };

export function spokenNumbers(text) {
  text = text.replace(DATE, (...args) => {
    const g = args[args.length - 1], whole = args[0];
    const prep = (g.prep || "").toLowerCase(), day = Number(g.day);
    if (day < 1 || day > 31) return whole;
    const caseName = { "к": "dative", "на": "accusative", "по": "accusative" }[prep] || "genitive";
    let out = (g.prep ? g.prep + " " : "") + ordinal(day, caseName === "accusative" ? "nominative" : caseName, "n") + " " + g.month;
    if (g.year) out += " " + ordinal(Number(g.year), "genitive") + " года";
    return out;
  });
  text = text.replace(YEAR, (...args) => {
    const g = args[args.length - 1], offset = args[args.length - 3], whole = args[0], source = args[args.length - 2];
    const prep = (g.prep || "").toLowerCase();
    let unit = g.unit, end = "";
    if (unit === "г.") {
      unit = prep === "в" ? "году" : "года";
      const after = source.slice(offset + whole.length).trimStart();
      if (!after || after[0] !== after[0].toLowerCase()) end = ".";
    }
    let caseName = { "году": prep === "к" ? "dative" : "prepositional", "года": "genitive", "год": "nominative" }[unit];
    return (g.prep ? g.prep + " " : "") + ordinal(Number(g.year), caseName) + " " + unit + end;
  });
  return text.replace(GOVERNED, (...args) => {
    const g = args[args.length - 1];
    return g.prep + " " + cardinal(Number(g.number.replace(/\s/gu, "")), GOVERNED_CASE[g.prep.toLowerCase()]);
  });
}

// ---- bilingual.py russian_letter_names: in a sentence with Cyrillic, Roman numerals (I, V, X, L) become digits and
// all-caps Latin acronyms become Russian letter names (API → эй пи ай). The browser has no English front end yet, so this
// is the part of v0.4's reading of Latin text it shares with Python. ----
const LETTER_NAMES = { A: "эй", B: "би", C: "си", D: "ди", E: "и", F: "эф", G: "джи", H: "эйч", I: "ай", J: "джей", K: "кей", L: "эл",
  M: "эм", N: "эн", O: "оу", P: "пи", Q: "кью", R: "ар", S: "эс", T: "ти", U: "ю", V: "ви", W: "дабл-ю", X: "экс", Y: "уай", Z: "зед" };
const ROMAN = /^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/u;
const ROMAN_VALUE = { M: 1000, D: 500, C: 100, L: 50, X: 10, V: 5, I: 1 };
function roman(token) {
  if (!token || !ROMAN.test(token)) return null;
  let total = 0;
  for (let i = 0; i < token.length; i++) {
    const value = ROMAN_VALUE[token[i]], next = token[i + 1];
    total += next !== undefined && ROMAN_VALUE[next] > value ? -value : value;
  }
  return total;
}
// bilingual.py _caps_words: 4-6 letter all-caps tokens read as English words (ATLAS, UNIX); set by the constructor.
let CAPS_WORDS = new Set();
export function russianLetterNames(text, caps = CAPS_WORDS) {
  if (!/[а-яё]/iu.test(text)) return text;
  text = text.replace(/(?<![A-Za-z0-9/])[IVXL]+(?![A-Za-z0-9/])/gu, (m) => (roman(m) ? String(roman(m)) : m));
  return text.replace(/(?<![A-Za-z0-9])[A-Z]{2,6}(?:\/[A-Z]{2,6})*(?![A-Za-z0-9])/gu,
    (m) => (m.length >= 4 && caps.has(m.toLowerCase()) ? m.toLowerCase()
      : [...m].filter((ch) => ch !== "/").map((ch) => LETTER_NAMES[ch]).join(" ")));
}

// text.py _compound_split: eSpeak stresses the first part of видео-/аудио-... compounds; read the unstressed prefix
// and then the known word with its own stress.
const COMPOUND_PREFIXES = ["видео", "аудио", "радио", "фото", "медиа", "стерео"];
export function compoundSplit(spelling, table) {
  if (Object.hasOwn(table.defaults, spelling) || Object.hasOwn(table.variants, spelling)) return null;
  for (const prefix of COMPOUND_PREFIXES) {
    const rest = spelling.slice(prefix.length);
    if (spelling.startsWith(prefix) && [...rest].length >= 3 && Object.hasOwn(table.defaults, rest)) return [prefix, rest];
  }
  return null;
}

/** The stressed vowel number the classifier picks for words[i] (text.py _context_stress). */
export function contextStress(entry, words, i) {
  const features = ["b"], scheme = entry.scheme || 1;
  for (const k of [-2, -1, 1, 2]) {
    const j = i + k;
    const w = j >= 0 && j < words.length ? words[j] : j < 0 ? "^" : "$";
    if (scheme === 1) {
      features.push(`${k}=${w}`);
      if ([...w].length > 3) features.push(`${k}s=${[...w].slice(-3).join("")}`);
    } else features.push(`${k}=${[...w].slice(0, 4).join("")}`);
  }
  if (scheme === 2) {
    const bag = new Set();
    for (let j = Math.max(0, i - 4); j < Math.min(words.length, i + 5); j++)
      if (j !== i && [...words[j]].length > 2) bag.add(`c=${[...words[j]].slice(0, 4).join("")}`);
    features.push(...[...bag].sort());   // as text.py: sorted, the same sum order
  }
  const scores = entry.classes.map(() => 0);
  for (const f of features) {
    const row = Object.hasOwn(entry.weights, f) ? entry.weights[f] : [];
    row.forEach((v, c) => { scores[c] += v; });
  }
  let best = 0;
  scores.forEach((v, c) => { if (v > scores[best]) best = c; });
  return entry.classes[best];
}

// bilingual.py: a run of Latin words, and the one-letter prepositions read as a bare consonant before it.
const LATIN_WORD = String.raw`[A-Za-z]+[0-9]*(?:['/.-][A-Za-z0-9]+)*\.?`;   // bilingual.py: the stop stays with the word ("vs.")
const englishRun = () => new RegExp(String.raw`(\^?${LATIN_WORD}(?:\s+\^?${LATIN_WORD})*)`, "u");
const CLITICS = { "в": ["v"], "к": ["k"], "с": ["s"] };
function cliticBeforeEnglish(part, result) {
  const words = part.toLowerCase().match(/[а-яё]+/gu) || [];
  const last = words[words.length - 1];
  if (!last || !CLITICS[last] || !part.trimEnd().toLowerCase().endsWith(last) || !result.words.length) return result;
  const [start, end] = result.words[result.words.length - 1];
  const symbols = [...result.symbols.slice(0, start), ...CLITICS[last], ...result.symbols.slice(end)];
  const stress = [...result.stress.slice(0, start), 0, ...result.stress.slice(end)];
  return { ...result, symbols, stress, ids: null, words: [...result.words.slice(0, -1), [start, start + 1]] };
}

// text.py _v2_spoken_greek: Greek letters by their Russian names.
const GREEK = { "α": "альфа", "β": "бета", "γ": "гамма", "δ": "дельта", "ε": "эпсилон", "ζ": "дзета", "η": "эта", "θ": "тета", "ι": "йота", "κ": "каппа", "λ": "лямбда", "μ": "мю", "ν": "ню", "ξ": "кси", "ο": "омикрон", "π": "пи", "ρ": "ро", "σ": "сигма", "ς": "сигма", "τ": "тау", "υ": "ипсилон", "φ": "фи", "χ": "хи", "ψ": "пси", "ω": "омега" };
const GREEK_LOWER = new RegExp("[" + Object.keys(GREEK).join("") + "]", "gu");
const GREEK_UPPER = new RegExp("[" + Object.keys(GREEK).join("").toUpperCase() + "]", "gu");
export function spokenGreek(text) {
  return text.replace(GREEK_UPPER, (m) => GREEK[m.toLowerCase()]).replace(GREEK_LOWER, (m) => GREEK[m]);
}

export class NothingToPronounce extends Error {}
export class UnsupportedAccent extends Error {}
const UNRESOLVED = [];
/** Words whose + mark could not be applied since the last call (read as eSpeak does); clears the list. */
export function takeUnresolvedAccents() { return UNRESOLVED.splice(0); }

export function normalizeText(text) {
  text = text.normalize("NFC").replace(/[«»„“”’–―\[\]{}]/gu, (c) => QUOTES[c]);
  text = text.replace(/\.{3,}/gu, "…");
  text = text.replace(/-{2,}|\s-\s/gu, " — ");
  return text.replace(/\s+/gu, " ").trim();
}

const isDigit = (c) => /^\p{Nd}$/u.test(c);
const isAlpha = (c) => /^\p{L}$/u.test(c);

export function* chunks(text) {
  let start = 0;
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    const char = chars[i];
    if (!PUNCT_SET.has(char)) continue;
    const before = i ? chars[i - 1] : "", after = i + 1 < chars.length ? chars[i + 1] : "";
    if (".,:".includes(char) && isDigit(before) && isDigit(after)) continue;
    if (char === "'" && isAlpha(before) && isAlpha(after)) continue;
    const piece = chars.slice(start, i).join("").trim();
    if (piece) yield [false, piece];
    yield [true, char];
    start = i + 1;
  }
  const rest = chars.slice(start).join("").trim();
  if (rest) yield [false, rest];
}

// text.py _soft_nl: eSpeak NG ru writes н/л hard before a consonant and at word end even after ь (день -> dʲen);
// restore nʲ/ɭʲ where the spelling has нь/ль and every н (л) kept its phone. Synthesis only.
const SOFT_NL = [["н", "n", "nʲ"], ["л", "ɭ", "ɭʲ"]];
export function softNl(spelling, raw) {
  if (!spelling.includes("ь") || raw.trim().split(/\s+/u).length !== 1) return raw;
  const units = raw.split(SEPARATOR), letters = spelling.toLowerCase(), bare = (u) => u.replace(/^[ˈˌ]+/u, "");
  for (const [letter, hard, soft] of SOFT_NL) {
    const where = [...letters].map((ch, i) => (ch === letter ? i : -1)).filter((i) => i >= 0);
    const phones = units.map((u, k) => ([hard, soft].includes(bare(u)) ? k : -1)).filter((k) => k >= 0);
    if (where.length !== phones.length) continue;
    where.forEach((i, j) => {
      const k = phones[j];
      if (letters[i + 1] === "ь" && bare(units[k]) === hard) units[k] = units[k].slice(0, units[k].length - hard.length) + soft;
    });
  }
  return units.join(SEPARATOR);
}
const STOIT = /(?<![а-яё+\u0301-])(стоит)(?=\s+(?:ли|того|денег|дорого|дешево|дёшево|копеек|рубл[ейяь]+|доллар[а-яё]*|евро|тысяч[а-яё]*|миллион[а-яё]*|(?:[а-яё]+\s+){0,2}(?!(?:пять|шесть|девять|десять|[а-яё]+дцать)(?![а-яё]))[а-яё]+(?:ть|ти|чь)(?:ся|сь)?)(?![а-яё]))/giu;
const STOIT_PRICE = /(?<![а-яё])(сколько\s+(?:[а-яё]+\s+)?)(стоит)(?![а-яё+\u0301])/giu;
// text.py _VESA_*: plural веса\u0301 only on clear signs (plural word before, «weights of …» noun after, sentence start).
const VESA_AFTER = /(?<![а-яё])((?:все|эти|те|наши|ваши|свои|мои|твои|[а-яё]+ые|[а-яё]+[кгхжшщч]ие)\s+)(веса)(?![а-яё+\u0301])/giu;
const VESA_BEFORE = /(?<![а-яё+\u0301-])(веса)(?=\s+(?:модели|моделей|модель|сети|сетей|сеть|нейросети|нейросетей|слоя|слоёв|слоев|связей|элементов|признаков|нейронов|рёбер|ребер|графа|классификатора)(?![а-яё]))/giu;
const VESA_START = /(^|[.!?…]\s+)(веса)(?=\s+[а-яё])/gimu;
// text.py _GEN_PL: genitive singular (stem stress) or plural (ending stress) of masculine nouns with a stressed plural ending.
const GEN_PL = {
  "мастера": [1, 3], "доктора": [1, 3], "повара": [1, 3], "директора": [2, 4], "профессора": [2, 4],
  "инспектора": [2, 4], "учителя": [2, 4], "тенора": [2, 3], "сторожа": [1, 3], "кучера": [1, 3],
  "фельдшера": [1, 3], "слесаря": [1, 3], "токаря": [1, 3], "пекаря": [1, 3], "лекаря": [1, 3], "егеря": [1, 3],
  "города": [1, 3], "дома": [1, 2], "леса": [1, 2], "голоса": [1, 3], "берега": [1, 3], "поезда": [1, 3],
  "острова": [1, 3], "номера": [1, 3], "корпуса": [1, 3], "тона": [1, 2], "бока": [1, 2], "цвета": [1, 2],
  "тома": [1, 2], "глаза": [1, 2], "адреса": [1, 3], "катера": [1, 3], "купола": [1, 3], "колокола": [1, 4],
  "пояса": [1, 3], "паспорта": [1, 3], "округа": [1, 3], "сорта": [1, 2], "края": [1, 2], "луга": [1, 2],
  "рога": [1, 2], "века": [1, 2], "вечера": [1, 3], "ордера": [1, 3], "якоря": [1, 3], "погреба": [1, 3],
};
const PEOPLE = new Set(["мастера", "доктора", "повара", "директора", "профессора", "инспектора", "учителя", "тенора",
  "сторожа", "кучера", "фельдшера", "слесаря", "токаря", "пекаря", "лекаря", "егеря"]);
const NO_PLURAL_CUE = new Set(["дома", "века"]);
const GEN_PL_WORD = new RegExp("(?<![а-яё+\\u0301-])(?:" + Object.keys(GEN_PL).join("|") + ")(?![а-яё+\\u0301-])", "giu");
const GEN_BEFORE = /(?<![а-яё])(?:нет|без|у|от|до|из|для|около|возле|после|кроме|вокруг|мимо|против|вместо|посреди|два|три|четыре|оба|полтора)\s+(?:[а-яё]+(?:ого|его|ой|ей|ых|их)\s+)?$/iu;
const PL_BEFORE = /(?<![а-яё])(?:все|эти|те|наши|ваши|свои|мои|твои|многие|они|вы|[а-яё]+ые|[а-яё]+[кгхжшщч]ие)\s+$/iu;
const PL_VERB = "(?!или(?![а-яё]))[а-яё]+(?:ли|лись|ют|ются|ят|ятся)(?![а-яё])";
const PL_AFTER = new RegExp("^\\s+" + PL_VERB, "iu");
const PL_AFTER_START = new RegExp("^(?:\\s+[а-яё]+){0,2}\\s+" + PL_VERB, "iu");
const SENTENCE_START = /(?:^|[.!?…]\s+)$/u;

// text.py _lock_stress: «замок» with a lock word within two words on either side is замо́к.
const LOCK_CUE = "(?:с?лома[\\p{L}\\p{N}_]*|слом[\\p{L}\\p{N}_]*|взлом[\\p{L}\\p{N}_]*|(?:заел|заед)[\\p{L}\\p{N}_]*|заклин[\\p{L}\\p{N}_]*|ключ[\\p{L}\\p{N}_]*|скважин[\\p{L}\\p{N}_]*|двер[\\p{L}\\p{N}_]*|калитк[\\p{L}\\p{N}_]*|сейф[\\p{L}\\p{N}_]*|" +
  "чемодан[\\p{L}\\p{N}_]*|кодов[\\p{L}\\p{N}_]*|навесн[\\p{L}\\p{N}_]*|врезн[\\p{L}\\p{N}_]*|вре[зж][\\p{L}\\p{N}_]*|дверн[\\p{L}\\p{N}_]*|амбарн[\\p{L}\\p{N}_]*|отмычк[\\p{L}\\p{N}_]*|щеколд[\\p{L}\\p{N}_]*|защ[её]лк[\\p{L}\\p{N}_]*|" +
  "личинк[\\p{L}\\p{N}_]*|цилиндров[\\p{L}\\p{N}_]*|электронн[\\p{L}\\p{N}_]*|кнопочн[\\p{L}\\p{N}_]*)";
const LOCK_BEFORE = new RegExp("(?<![а-яё])" + LOCK_CUE + "(?:[^\\p{L}\\p{N}_.!?;]+[а-яё]+)?[^\\p{L}\\p{N}_.!?;]+$", "iu");
const LOCK_AFTER = new RegExp("^(?:[^\\p{L}\\p{N}_.!?;]+[а-яё]+)?[^\\p{L}\\p{N}_.!?;]+" + LOCK_CUE + "(?![а-яё])", "iu");
const ZAMOK = /(?<![а-яё+́-])замок(?![а-яё+́-])/giu;

function lockStress(text) {
  return text.replace(ZAMOK, (word, index) => {
    const before = text.slice(0, index), after = text.slice(index + word.length);
    return LOCK_BEFORE.test(before) || LOCK_AFTER.test(after) ? word.slice(0, 3) + "+" + word.slice(3) : word;
  });
}

function genPlStress(text) {
  return text.replace(GEN_PL_WORD, (word, index) => {
    const spelling = word.toLowerCase();
    const [gen, plural] = GEN_PL[spelling];
    const before = text.slice(0, index), after = text.slice(index + word.length);
    let vowel;
    if (GEN_BEFORE.test(before)) vowel = gen;
    else if (!NO_PLURAL_CUE.has(spelling) && PL_BEFORE.test(before)) vowel = plural;
    else if (PEOPLE.has(spelling)) {
      const pluralVerb = PL_AFTER.test(after) || (SENTENCE_START.test(before) && PL_AFTER_START.test(after));
      vowel = pluralVerb ? plural : gen;
    } else return word;
    let count = 0;
    for (let i = 0; i < spelling.length; i++) {
      if (isRuVowel(spelling[i]) && ++count === vowel) return word.slice(0, i) + "+" + word.slice(i);
    }
    return word;
  });
}

function* wordPhones(rawWord) {
  for (const unit of rawWord.split(SEPARATOR)) {
    let level = 0;
    for (const c of unit) if (c in STRESS) { level = STRESS[c]; break; }
    const phone = [...unit].filter((c) => !(c in STRESS) && !CF.test(c)).join("");
    if (!phone) continue;
    const mapped = PHONE_SET.has(phone) ? [phone] : FALLBACK[phone] || null;
    let carrier = 0;
    if (mapped) { const k = mapped.findIndex((p) => VOWEL_SET.has(p)); carrier = k < 0 ? 0 : k; }
    yield [phone, mapped, carrier, level];
  }
}

function wordStress(rawWord) {
  const vowels = [];
  for (const [, mapped, carrier, level] of wordPhones(rawWord))
    (mapped || []).forEach((p, i) => { if (VOWEL_SET.has(p)) vowels.push(i === carrier ? level : 0); });
  const k = vowels.findIndex((s) => s === 1);
  return [vowels.length, k < 0 ? null : String(k + 1)];
}

const countVowels = (s) => [...s].filter(isRuVowel).length;

function v2Parse(word) {
  const spelling = [], marks = [];
  let vowelIndex = 0, before = false;
  for (const char of word.toLowerCase()) {
    if (char === "+") {
      if (before) throw new UnsupportedAccent(`повторный знак ударения: ${word}`);
      before = true;
    } else if (char === "́") {
      if (before || !spelling.length || !isRuVowel(spelling[spelling.length - 1]))
        throw new UnsupportedAccent(`ударение стоит не над гласной: ${word}`);
      marks.push(vowelIndex);
    } else {
      if (before && !isRuVowel(char)) throw new UnsupportedAccent(`знак + стоит не перед гласной: ${word}`);
      spelling.push(char);
      if (isRuVowel(char)) { vowelIndex += 1; if (before) marks.push(vowelIndex); }
      before = false;
    }
  }
  if (before || new Set(marks).size !== marks.length) throw new UnsupportedAccent(`неверная разметка ударения: ${word}`);
  return [spelling.join(""), marks];
}

const removeStress = (raw) => raw.replace(/[ˈˌ]/gu, "");

function v2WordStress(raw, expected) {
  let vowels = [];
  for (const [, mapped, carrier, level] of wordPhones(raw))
    (mapped || []).forEach((p, i) => { if (VOWEL_SET.has(p)) vowels.push([p, i === carrier ? level : 0]); });
  const withoutSoftSign = vowels.filter(([p]) => p !== "ɪ^");
  if (vowels.length !== expected && withoutSoftSign.length === expected) vowels = withoutSoftSign;
  const k = vowels.findIndex(([, l]) => l === 1);
  return [vowels.length, k < 0 ? null : String(k + 1)];
}

// text.py _stress_variants: stress options the table lacks (замка́, за́мке); set by the Frontend constructor.
let STRESS_VARIANTS = {};

// text.py _restress: moving a stress the user marked with "+" when the table has no such variant.
const RESTRESS = {"а|A":"ʌ","а|A$":"a","а|A$|C":"a","а|A$|V":"a","а|A$|Ж":"a","а|A$|Ч":"ʌ","а|A|C":"ʌ","а|A|V":"ʌ","а|A|Ж":"ʌ","а|A|Ч":"ʌ","а|P":"ʌ","а|P1":"a","а|P1|#":"a","а|P1|C":"a","а|P1|V":"a","а|P1|Ж":"a","а|P1|Ч":"a","а|P|#":"a","а|P|C":"ʌ","а|P|V":"ʌ","а|P|Ж":"ʌ","а|P|Ч":"ʌ","а|S":"ɑ","а|S$":"ɑ","а|S$|C":"ɑ","а|S$|V":"ɑ","а|S$|Ж":"ɑ","а|S$|Ч":"ɑ","а|S|#":"ɑ","а|S|C":"ɑ","а|S|V":"ɑ","а|S|Ж":"ɑ","а|S|Ч":"ɑ","е|A":"i","е|A$":"ɪ","е|A$|C":"i","е|A$|V":"ɪ","е|A$|Ж":"y","е|A$|Ч":"i","е|A$|ь":"ɪ","е|A|C":"i","е|A|V":"i","е|A|Ж":"y","е|A|Ч":"i","е|A|ь":"i","е|P":"i","е|P1":"i","е|P1|#":"ɪ","е|P1|C":"i","е|P1|V":"i","е|P1|Ж":"y","е|P1|Ч":"i","е|P1|ь":"i","е|P|#":"ɪ","е|P|C":"i","е|P|V":"i","е|P|Ж":"y","е|P|Ч":"i","е|P|ь":"i","е|S":"e","е|S$":"e","е|S$|C":"e","е|S$|Ж":"ɛ","е|S$|Ч":"e","е|S$|ь":"e","е|S|#":"e","е|S|C":"e","е|S|V":"e","е|S|Ж":"ɛ","е|S|Ч":"e","е|S|ь":"e","и|A":"i","и|A$":"ɪ","и|A$|C":"ɪ","и|A$|V":"ɪ","и|A$|Ж":"y","и|A$|Ч":"ɪ","и|A$|ь":"ɪ","и|A|C":"i","и|A|V":"i","и|A|Ж":"y","и|A|Ч":"i","и|A|ь":"i","и|P":"i","и|P1":"i","и|P1|#":"ɪ","и|P1|C":"i","и|P1|V":"i","и|P1|Ж":"y","и|P1|Ч":"i","и|P|#":"ɪ","и|P|C":"i","и|P|V":"i","и|P|Ж":"y","и|P|Ч":"i","и|S":"i","и|S$":"ɪ","и|S$|C":"ɪ","и|S$|V":"ɪ","и|S$|Ж":"y","и|S$|Ч":"ɪ","и|S$|ь":"ɪ","и|S|#":"ɪ","и|S|C":"i","и|S|V":"i","и|S|Ж":"y","и|S|Ч":"i","и|S|ь":"i","о|A":"ʌ","о|A$":"ʌ","о|A$|C":"ʌ","о|A$|V":"ʌ","о|A$|ь":"ʌ","о|A|C":"ʌ","о|A|V":"ʌ","о|A|Ж":"ʌ","о|P":"ʌ","о|P1":"ʌ","о|P1|#":"ʌ","о|P1|C":"ʌ","о|P1|V":"ʌ","о|P1|Ж":"ʌ","о|P|#":"ʌ","о|P|C":"ʌ","о|P|V":"ʌ","о|P|Ж":"ʌ","о|P|Ч":"ʌ","о|S":"o","о|S$":"o","о|S$|C":"o","о|S$|Ж":"o","о|S$|Ч":"o","о|S|#":"o","о|S|C":"o","о|S|V":"o","о|S|Ж":"o","о|S|Ч":"o","о|S|ь":"ɵ","у|A":"u","у|A$":"u","у|A$|C":"u","у|A$|V":"u","у|A$|Ж":"u","у|A$|Ч":"u","у|A|C":"u","у|A|V":"u","у|A|Ж":"u","у|A|Ч":"u","у|P":"u","у|P1":"u","у|P1|#":"u","у|P1|C":"u","у|P1|V":"u","у|P1|Ж":"u","у|P1|Ч":"u","у|P|#":"u","у|P|C":"u","у|P|V":"u","у|P|Ж":"u","у|P|Ч":"u","у|S":"u","у|S$":"u","у|S$|C":"u","у|S$|Ж":"u","у|S$|Ч":"u","у|S|#":"u","у|S|C":"u","у|S|V":"u","у|S|Ж":"u","у|S|Ч":"u","ы|A":"y","ы|A$":"y","ы|A$|C":"y","ы|A$|Ж":"y","ы|A|C":"y","ы|A|Ж":"y","ы|P":"y","ы|P1":"y","ы|P1|C":"y","ы|P1|Ж":"y","ы|P|C":"y","ы|S":"y","ы|S$":"y","ы|S$|C":"y","ы|S$|Ж":"y","ы|S|C":"y","ы|S|Ж":"y","э|A":"ɛ","э|A$":"ɛ","э|A$|V":"ɛ","э|A|C":"ɛ","э|A|V":"ɛ","э|P":"ɛ","э|P1":"ɛ","э|P1|#":"ɛ","э|P1|C":"ɛ","э|P1|V":"ɛ","э|P|#":"ɛ","э|P|C":"ɛ","э|P|V":"ɛ","э|S":"ɛ","э|S$":"ɛ","э|S$|C":"ɛ","э|S$|V":"ɛ","э|S|#":"ɛ","э|S|C":"ɛ","э|S|V":"ɛ","ю|A":"ju","ю|A$":"ju","ю|A$|C":"u\"","ю|A$|V":"ju","ю|A$|ь":"ju","ю|A|C":"u\"","ю|A|V":"ju","ю|P":"u\"","ю|P1":"u\"","ю|P1|#":"ju","ю|P1|C":"u\"","ю|P1|V":"ju","ю|P1|Ж":"u\"","ю|P1|ь":"ju","ю|P|#":"ju","ю|P|C":"u\"","ю|P|V":"ju","ю|S":"u\"","ю|S$":"u\"","ю|S$|C":"u\"","ю|S$|V":"ju","ю|S$|ь":"ju","ю|S|#":"ju","ю|S|C":"u\"","ю|S|V":"ju","ю|S|Ж":"u\"","ю|S|ь":"ju","я|A":"ja","я|A$":"ʌ","я|A$|C":"ʌ","я|A$|V":"ja","я|A$|Ч":"ʌ","я|A$|ь":"ja","я|A|C":"ʌ","я|A|V":"ja","я|A|ь":"ja","я|P":"ʌ","я|P1":"a","я|P1|#":"ja","я|P1|C":"a","я|P1|V":"ja","я|P1|ь":"ja","я|P|#":"ja","я|P|C":"ʌ","я|S":"ɑ","я|S$":"ɑ","я|S$|C":"ɑ","я|S$|V":"ja","я|S$|ь":"ja","я|S|#":"ja","я|S|C":"ɑ","я|S|V":"ja","я|S|ь":"ja","ё|P":"ʌ","ё|P1":"ʌ","ё|P1|C":"ʌ","ё|P|C":"ʌ","ё|S":"ɵ","ё|S$":"ɵ","ё|S$|V":"ɵ","ё|S$|ь":"ɵ","ё|S|#":"ɵ","ё|S|C":"ɵ","ё|S|V":"ɵ","ё|S|Ж":"o","ё|S|Ч":"ɵ","ё|S|ь":"ɵ"};
const RU_LETTER_VOWELS = "аеёиоуыэюя";

function restressKeys(spelling, stress) {
  const keys = [];
  let k = 0;
  for (let j = 0; j < spelling.length; j++) {
    const char = spelling[j];
    if (!RU_LETTER_VOWELS.includes(char)) continue;
    const place = (k === stress ? "S" : k === stress - 1 ? "P1" : k < stress ? "P" : "A") + (j === spelling.length - 1 ? "$" : "");
    const before = j ? spelling[j - 1] : null;
    const kind = before === null ? "#" : RU_LETTER_VOWELS.includes(before) ? "V" : "ьъ".includes(before) ? "ь" :
      "жшц".includes(before) ? "Ж" : "чщй".includes(before) ? "Ч" : "C";
    keys.push([`${char}|${place}|${kind}`, `${char}|${place}`]);
    k++;
  }
  return keys;
}

function restress(spelling, raw, current, desired) {
  const units = raw.split(SEPARATOR);
  const slots = [];
  units.forEach((unit, i) => { if (VOWEL_SET.has(unit.replace(/^[ˈˌ]+/, ""))) slots.push(i); });
  const old = restressKeys(spelling, Number(current) - 1), next = restressKeys(spelling, Number(desired) - 1);
  if (slots.length !== next.length) return null;
  const guess = (key) => RESTRESS[key[0]] || RESTRESS[key[1]];
  slots.forEach((i, n) => {
    const was = old[n][0], key = next[n];
    let phone = units[i].replace(/^[ˈˌ]+/, "");
    const secondary = units[i].startsWith("ˌ");
    const touched = was.includes("|S") || key[0].includes("|S");
    if (was !== key[0] && phone !== "ja" && phone !== "ju" && (touched || phone === guess([was, was.slice(0, was.lastIndexOf("|"))])))
      phone = guess(key) || phone;
    units[i] = (key[0].includes("|S") ? "ˈ" : secondary ? "ˌ" : "") + phone;
  });
  return units.join(SEPARATOR);
}

function v2Pronunciation(spelling, marks, raw, table, requireStress = false) {
  if (marks.length > 1) throw new UnsupportedAccent(`несколько основных ударений: ${spelling}`);
  let desired = marks.length ? String(marks[0]) : (table.defaults[spelling] ?? null);
  if (desired === null && !requireStress) return raw;
  const expected = countVowels(spelling);
  const [vowels, current] = v2WordStress(raw, expected);
  if (desired === null && expected === 1) desired = "1";
  if (desired === null) {
    if (current !== null) return raw;
    throw new UnsupportedAccent(`не удалось определить ударение основы ${spelling}`);
  }
  if (vowels === expected && current === desired) return raw;
  const variant = (table.variants[spelling] || {})[desired] || (STRESS_VARIANTS[spelling] || {})[desired];
  if (variant !== undefined && !variant.includes(" ") && wordStress(variant)[1] === desired) return variant;
  if (vowels === expected && expected === 1 && desired === "1") {
    const units = removeStress(raw).split(SEPARATOR);
    for (let i = 0; i < units.length; i++) {
      const first = wordPhones(units[i]).next().value;
      if (first && (first[1] || []).some((p) => VOWEL_SET.has(p))) { units[i] = "ˈ" + units[i]; return units.join(SEPARATOR); }
    }
  }
  if ((marks.length || requireStress) && vowels === expected && current !== null) {
    const moved = restress(spelling, raw, current, desired);
    if (moved !== null) return moved;
  }
  if (marks.length) {
    // text.py: at synthesis a + that cannot be applied does not stop the text; the word is read as eSpeak does (01.12).
    console.warn(`ударение не поставлено, слово прочитано как в eSpeak: ${spelling} (гласная ${desired})`);
    UNRESOLVED.push(spelling);
    return raw;
  }
  if (requireStress) throw new UnsupportedAccent(`нет проверенного произношения ${spelling} с ударением на гласной ${desired}`);
  return raw;
}

function v2Compound(word, raw, table, rawFor, forms = {}) {
  const parts = word.split("-");
  const parsed = parts.map(v2Parse);
  const spellings = parsed.map((p) => p[0]);
  if (parts.length === 2 && spellings[0] === "из" && spellings[1] === "за") {
    if (parsed.some(([, m]) => m.length)) throw new UnsupportedAccent("явное ударение на предлоге 'из-за' не поддерживается");
    return removeStress(raw);
  }
  const suffix = parts.length > 1 && V2_SUFFIXES.has(spellings[spellings.length - 1]) ? spellings[spellings.length - 1] : null;
  const prefix = parts.length > 1 && spellings[0] === "кое";
  if (!suffix && !prefix) {
    const [s, m] = v2Parse(word);
    const split = compoundSplit(s, table), headVowels = split ? countVowels(split[0]) : 0;
    if (split && (!m.length || (m.length === 1 && m[0] > headVowels)))
      return [removeStress(rawFor(split[0])), v2Pronunciation(split[1], m.map((x) => x - headVowels), rawFor(split[1]), table)].join(SEPARATOR);
    // text.py _stress_forms: word forms outside the table whose eSpeak stress is wrong (саундтрека).
    const known = Object.hasOwn(table.defaults, s) || Object.hasOwn(table.variants, s);
    if (!known && Object.hasOwn(forms, s) && (!m.length || (m.length === 1 && wordStress(forms[s])[1] === String(m[0])))) return forms[s];
    return v2Pronunciation(s, m, raw, table);
  }
  const start = prefix ? 1 : 0, end = parts.length - (suffix ? 1 : 0);
  if (end - start !== 1) throw new UnsupportedAccent(`неподдерживаемое дефисное слово: ${word}`);
  const [base, baseMarks] = parsed[start];
  if (prefix && parsed[0][1].length) throw new UnsupportedAccent(`основное ударение на приставке кое- не поддерживается: ${word}`);
  if (suffix && parsed[parsed.length - 1][1].length) throw new UnsupportedAccent(`ударение на частице -${suffix} не поддерживается: ${word}`);
  const expected = countVowels(spellings.join(""));
  let vowels = [];
  for (const [, mapped, carrier, level] of wordPhones(raw))
    (mapped || []).forEach((p, i) => { if (VOWEL_SET.has(p)) vowels.push([p, i === carrier ? level : 0]); });
  if (vowels.length !== expected) { const f = vowels.filter(([p]) => p !== "ɪ^"); if (f.length === expected) vowels = f; }
  const prefixCount = prefix ? countVowels(spellings[0]) : 0, baseCount = countVowels(base);
  const primary = []; vowels.forEach(([, l], i) => { if (l === 1) primary.push(i + 1); });
  if (vowels.length === expected && primary.length === 1 && prefixCount < primary[0] && primary[0] <= prefixCount + baseCount)
    if (!baseMarks.length || primary[0] - prefixCount === baseMarks[0]) return raw;
  const main = v2Pronunciation(base, baseMarks, rawFor(base), table, true);
  const result = [];
  if (prefix) result.push(removeStress(rawFor("кое")));
  result.push(main);
  if (suffix) result.push(suffix === "то" ? "t_ʌ" : removeStress(rawFor(suffix)));
  return result.join(SEPARATOR);
}

export class Frontend {
  /** espeak: the module from tv-espeak.mjs; pronunciations: the "pronunciations" object of the model JSON;
   *  homographs: homograph_defaults.json ({word: {default}}); homographModel: homograph_model.json. */
  constructor(espeak, pronunciations, homographs, homographModel = {}, stressForms = {}, stressVariants = {}, capsWords = [], yoWords = []) {
    STRESS_VARIANTS = stressVariants;
    this.yoWords = new Map(yoWords.map((w) => [w.replaceAll("ё", "е"), w]));   // yo_words.json (text.py _yo_words)
    CAPS_WORDS = new Set(capsWords);
    this.stressForms = stressForms;         // stress_forms.json: word forms outside the table (text.py _stress_forms)
    this.homographModel = homographModel;   // homograph_model.json: per-word stress in context (text.py _context_stress)
    this.espeak = espeak;
    this.table = pronunciations;
    this.homographs = Object.fromEntries(Object.entries(homographs).map(([w, v]) => [w, v.default]));
    if (espeak.ccall("tv_init", "number", ["string", "string"], ["/espeak-ng-data", "ru"]) !== 0) throw new Error("eSpeak NG did not start");
    this.version = espeak.ccall("tv_version", "string", [], []);
  }

  /** phonemizer EspeakBackend.phonemize([line], Separator(phone="_", word=" "), strip=True) for one line. */
  espeakLine(line) {
    line = line.replace(PHONEMIZER_MARKS, " ").trim();
    let out = this.espeak.ccall("tv_phonemize", "string", ["string"], [line]);
    out = out.trim().replaceAll("\n", " ").replaceAll("  ", " ");
    out = out.replace(/_+/gu, "_").replace(/_ /gu, " ");
    if (/\(.+?\)/u.test(out)) out = out.replace(/\(.+?\)/gu, "");
    if (!out) return "";
    return out.split(" ").map((w) => w.trim()).join(" ");
  }

  known(spelling) { return spelling in this.table.defaults || spelling in this.table.variants; }

  inferenceHints(text) {
    // text.py _STOIT / _STOIT_PRICE: сто́ит before an infinitive, a price, «ли»/«того», and after «сколько».
    text = text.replace(STOIT, (m, w) => w.slice(0, 2) + "+" + w.slice(2)).replace(STOIT_PRICE, (m, a, w) => a + w.slice(0, 2) + "+" + w.slice(2));
    text = text.replace(VESA_AFTER, (m, a, w) => a + w.slice(0, 3) + "+" + w.slice(3)).replace(VESA_BEFORE, (m, w) => w.slice(0, 3) + "+" + w.slice(3))
      .replace(VESA_START, (m, a, w) => a + w.slice(0, 3) + "+" + w.slice(3));
    text = genPlStress(text);
    text = lockStress(text);
    const CONTEXT = /[а-яё]+/gu, strip = (t) => t.toLowerCase().replace(/[+\u0301^]/gu, "");
    const context = strip(text).match(CONTEXT) || [];
    return text.replace(V2_WORD(), (word, index) => {
      if (word.includes("+") || word.includes("́") || word.includes("-")) return word;
      let spelling = word.toLowerCase();
      if (spelling === "всем" && /(?<![\p{L}\p{N}_-])(?:о|обо) \^?$/iu.test(text.slice(0, index))) {
        return word.slice(0, 2) + (word[2] === "Е" ? "Ё" : "ё") + word.slice(3);
      }
      if (spelling.includes("е") && !this.known(spelling)) {
        const upper = (i) => word[i] === word[i].toUpperCase() && word[i] !== word[i].toLowerCase();
        let restored = false;
        for (let i = 0; i < spelling.length; i++) {
          if (spelling[i] === "е" && this.known(spelling.slice(0, i) + "ё" + spelling.slice(i + 1))) {
            word = word.slice(0, i) + (upper(i) ? "Ё" : "ё") + word.slice(i + 1);
            spelling = word.toLowerCase();
            restored = true;
            break;
          }
        }
        const dotted = restored ? undefined : this.yoWords.get(spelling);   // ёлку, мёд: words that exist only with ё
        if (dotted !== undefined) {
          const i = dotted.indexOf("ё");
          word = word.slice(0, i) + (upper(i) ? "Ё" : "ё") + word.slice(i + 1);
          spelling = dotted;
        }
      }
      let vowel;
      if (Object.hasOwn(this.homographModel, spelling) && !spelling.includes("ё")) {
        const position = (strip(text.slice(0, index)).match(CONTEXT) || []).length;
        vowel = position < context.length ? contextStress(this.homographModel[spelling], context, position) : undefined;
      } else {
        vowel = spelling in this.table.defaults ? undefined : this.homographs[spelling];
      }
      if (vowel === undefined || spelling.includes("ё")) return word;
      let count = 0;
      for (let i = 0; i < spelling.length; i++) {
        if (isRuVowel(spelling[i]) && String(++count) === vowel) return word.slice(0, i) + "+" + word.slice(i);
      }
      return word;
    });
  }

  /** Text -> {symbols, ids, stress, unknown}, as tiny_vanya.text.phonemize(text) with the v2 front end. */
  /** English front end (bilingual.py): pieces(text) -> dizione Engine.pieces as plain arrays (worker: Pyodide), and
   *  the model's 116 symbols. Without it, Latin words are read by the Russian front end, as before v0.4. */
  setEnglish(pieces, symbols) {
    this.englishPieces = pieces;
    this.biSymbolToId = new Map(symbols.map((s, i) => [s, i]));
    this.biPhones = new Set([...PHONE_SET, ...symbols.slice(SYMBOLS.length)]);
  }

  /** Text -> {symbols, ids, stress, unknown, words, focus}: bilingual.py phonemize_bilingual (accent_text None). */
  phonemize(text) {
    if (typeof text !== "string" || !/[а-яА-ЯёЁa-zA-Z0-9]/u.test(text)) throw new NothingToPronounce("в тексте нет букв или цифр для произношения");
    text = russianLetterNames(text.replace(/\^\s+/gu, "^"));
    if (!this.englishPieces || !englishRun().test(text)) return this.phonemizeV2(text);
    let marked = normalizeText(text).replace(/\^\s+/gu, "^");
    if (!/[а-яё]/iu.test(marked)) return this.english(marked);
    const spoken = (s) => this.biPhones.has(s) || s === UNK;
    const symbols = [BOS], stress = [0], words = [], unknown = [];
    let focus = null;
    const parts = marked.split(englishRun());
    parts.forEach((part, index) => {
      let result;
      if (index % 2) {
        result = this.english(part);
        // bilingual.py: an abbreviation's stop is no sentence end when the sentence goes on in small letters.
        const n = result.symbols.length;
        if (part.endsWith(".") && result.symbols[n - 2] === "." && index + 1 < parts.length && /^\s*[а-яёa-z0-9]/u.test(parts[index + 1]))
          result = { ...result, symbols: [...result.symbols.slice(0, n - 2), result.symbols[n - 1]], stress: [...result.stress.slice(0, n - 2), result.stress[n - 1]] };
      }
      else if (/[а-яё0-9]/iu.test(part)) result = cliticBeforeEnglish(part, this.phonemizeV2(part));
      else {
        for (const [punct, symbol] of chunks(part))
          if (punct && symbols[symbols.length - 1] !== symbol) { symbols.push(symbol); stress.push(0); }
        return;
      }
      if (spoken(symbols[symbols.length - 1]) && spoken(result.symbols[1])) { symbols.push(SP); stress.push(0); }
      const shift = symbols.length - 1;   // each part carries its own BOS and EOS
      symbols.push(...result.symbols.slice(1, -1));
      stress.push(...result.stress.slice(1, -1));
      unknown.push(...result.unknown);
      if (focus === null && result.focus !== null && result.focus !== undefined) focus = words.length + result.focus;
      for (const [a, b] of result.words) words.push([a + shift, b + shift]);
    });
    return this.result(symbols, stress, words, unknown, focus);
  }

  result(symbols, stress, words, unknown, focus) {
    symbols.push(EOS); stress.push(0);
    return { symbols, ids: symbols.map((s) => this.biSymbolToId.get(s)), stress, unknown, words, focus };
  }

  /** bilingual.py _english: a run of English text through dizione. */
  english(text) {
    const at = text.indexOf("^");
    const marker = at >= 0, before = marker ? text.slice(0, at) : text, after = marker ? text.slice(at + 1) : "";
    const pieces = this.englishPieces((before + after).replaceAll("^", ""));
    let focus = 0;
    if (marker && before.trim()) for (const [punct, ws] of this.englishPieces(before)) if (!punct) focus += ws.length;
    const symbols = [BOS], stress = [0], words = [], unknown = [];
    for (const [punct, piece] of pieces) {
      if (punct) {
        if (symbols[symbols.length - 1] !== piece) { symbols.push(piece); stress.push(0); }
        continue;
      }
      for (const word of piece) {
        const last = symbols[symbols.length - 1];
        if (this.biPhones.has(last) || last === UNK) { symbols.push(SP); stress.push(0); }
        const start = symbols.length;
        for (let [phone, level] of word) {
          if (!this.biPhones.has(phone)) { unknown.push(phone); phone = UNK; level = 0; }
          symbols.push(phone); stress.push(level);
        }
        if (start < symbols.length) words.push([start, symbols.length]);
      }
    }
    if (!words.length) throw new NothingToPronounce("фонемизатор не нашёл произносимых слов");
    return this.result(symbols, stress, words, unknown, marker && focus < words.length ? focus : null);
  }

  /** Russian text -> phonemes with Dialogs v2 (text.py _phonemize_v2, accent_text None). */
  phonemizeV2(text) {
    if (typeof text !== "string" || !/[а-яА-ЯёЁa-zA-Z0-9]/u.test(text)) throw new NothingToPronounce("в тексте нет букв или цифр для произношения");
    const table = this.table;
    text = normalizeText(text);
    let marked = this.inferenceHints(spokenNumbers(spokenCurrency(spokenGreek(text))));
    let focus = null;
    if (marked.includes("^")) {
      // text.py: "^" before a word marks the focus of a question (intonation); it is no sound of its own.
      const at = marked.indexOf("^");
      focus = (marked.slice(0, at).replaceAll("^", "").match(V2_WORD()) || []).length;
      marked = marked.replaceAll("^", "");
    }
    const pieces = [...chunks(marked)];
    const wordLists = pieces.map(([punct, piece]) => (punct ? [] : piece.match(V2_WORD()) || []));
    for (const [punct, piece] of pieces)
      if (!punct && (/\+(?![аеёиоуыэюя])/iu.test(piece) || /(?<![аеёиоуыэюя])́/iu.test(piece)))
        throw new UnsupportedAccent(`некорректный знак ударения: ${piece}`);
    const spellings = new Set();
    for (const words of wordLists) for (const word of words) {
      const [spelling, marks] = v2Parse(word);
      spellings.add(spelling);
      for (const part of spelling.split("-")) spellings.add(part);
      const split = compoundSplit(spelling, table);
      if (split) for (const part of split) spellings.add(part);
    }
    const ordered = [...spellings].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const segments = pieces.filter(([p]) => !p).map(([, piece]) => piece.replace(ACUTE, "$1").replace(MARKED_VOWEL, ""));
    const rawSegments = segments.map((s) => this.espeakLine(s));
    const rawByWord = new Map(ordered.map((w) => [w, this.espeakLine(w)]));
    const rawFor = (w) => { if (!rawByWord.has(w)) throw new Error(`no raw for ${w}`); return rawByWord.get(w); };
    const symbols = [BOS], stresses = [0], unknown = [], spans = [];
    let segment = 0;
    pieces.forEach(([punct, piece], n) => {
      if (punct) {
        // text.py: a dash pauses as ";", except right after a single one-syllable word ("Я — врач")
        let prev = n > 0 && !pieces[n - 1][0] ? [...wordLists[n - 1]] : null;
        while (prev && prev.length > 1 && DASH_CONJUNCTIONS.has(v2Parse(prev[0])[0])) prev.shift();  // "а он — учитель"
        const short = prev !== null && prev.length === 1 && countVowels(v2Parse(prev[0])[0]) <= 1;
        const mark = piece === "—" && !short ? ";" : piece;
        if (symbols[symbols.length - 1] !== mark) { symbols.push(mark); stresses.push(0); }
        return;
      }
      const words = wordLists[n];
      let contextual = rawSegments[segment++].split(/\s+/u).filter(Boolean);
      if (contextual.length !== words.length) contextual = words.map((w) => rawFor(v2Parse(w)[0]));
      words.forEach((word, k) => {
        const raw = softNl(v2Parse(word)[0], v2Compound(word, contextual[k], table, rawFor, this.stressForms));
        let start = symbols.length;
        for (const rawWord of raw.split(/\s+/u).filter(Boolean)) {
          const last = symbols[symbols.length - 1];
          if (PHONE_SET.has(last) || last === UNK) { symbols.push(SP); stresses.push(0); }
          for (let [phone, mapped, carrier, level] of wordPhones(rawWord)) {
            if (!mapped && SPEAKABLE[phone]) { mapped = SPEAKABLE[phone]; const k = mapped.findIndex((p) => VOWEL_SET.has(p)); carrier = k < 0 ? 0 : k; }
            if (!mapped) { unknown.push(phone); mapped = [UNK]; } else [mapped, carrier] = speakable(mapped, carrier);
            mapped.forEach((p, i) => { symbols.push(p); stresses.push(i === carrier ? level : 0); });
          }
        }
        if (symbols[start] === SP) start += 1;
        spans.push([start, symbols.length]);
      });
    });
    if (!symbols.some((s) => PHONE_SET.has(s) || s === UNK)) throw new NothingToPronounce("фонемизатор не нашёл произносимых слов");
    symbols.push(EOS); stresses.push(0);
    return { symbols, ids: symbols.map((s) => SYMBOL_TO_ID.get(s)), stress: stresses, unknown,
             words: spans, focus: focus !== null && focus < spans.length ? focus : null };
  }
}

// ---- segments.py ----
const SPACE = /[\s﻿]+/gu;
const SENTENCE_END = /(?:(?<=[.!?…])|(?<=[.!?…]["')\]]))\s+(?=["'(\[]?[A-ZА-ЯЁ0-9])/u;
const NOT_AN_END = /(?:(?<![\p{L}\p{N}_])(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|no|inc|ltd|co|ул|им|стр|рис|e\.g|i\.e|a\.m|p\.m)|(?<![\p{L}\p{N}_])[A-ZА-ЯЁ])\.$/iu;
const CLAUSE_END = /(?<=[,;:—])\s+/u;
const TEXT_END = /[\s﻿]+$/u;
const CLOSING = "\"'”’)]»";
const hasAlnum = (s) => /[\p{L}\p{N}]/u.test(s);

export function sentences(text) {
  const parts = []; let current = "";
  for (const piece of text.replace(SPACE, " ").trim().split(SENTENCE_END)) {
    current = current ? `${current} ${piece}` : piece;
    if (!NOT_AN_END.test(current)) { parts.push(current); current = ""; }
  }
  if (current) parts.push(current);
  return parts.filter(hasAlnum);
}

export function finished(text) {
  const body = text.replace(TEXT_END, "");
  if (!body) return text;
  const words = body.split(/[\s﻿]+/u);
  const last = words[words.length - 1];
  let marked;
  if (hasAlnum(last)) {
    let stripped = last; while (stripped && CLOSING.includes(stripped[stripped.length - 1])) stripped = stripped.slice(0, -1);
    marked = ".!?…,;:".includes(stripped.slice(-1)) && stripped.length > 0;
  } else marked = [...last].some((c) => ".!?…".includes(c)) || [",", ";", ":"].includes(last);
  return marked ? text : body + ".";
}

export function shorter(text) {
  const pieces = text.split(CLAUSE_END);
  if (pieces.length > 1) return pieces;
  const words = text.split(" ");
  if (words.length < 2) return [];
  const half = Math.floor((words.length + 1) / 2);
  return [words.slice(0, half).join(" "), words.slice(half).join(" ")];
}

/** segments.utterances: a line break ends a sentence even without a mark. */
export function utterances(text) {
  return text.split(/[\r\n]+/u).filter((line) => line.trim()).flatMap((line) => sentences(finished(line)));
}
