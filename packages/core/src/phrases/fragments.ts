import type { Lang, PhraseCategory, PhraseRule } from '../types';

/**
 * Building blocks for the phrase dictionary. Every pattern runs on normalizeForMatch(text):
 * NFKC, lower-case, invisible characters removed, whitespace collapsed to one space and no spaces
 * between two CJK characters. Patterns are written in lower case and never use the g/y flags.
 */

/** Builds a RegExp from raw template text (backslashes kept as written); interpolations are fragments. */
export function rx(strings: TemplateStringsArray, ...fragments: string[]): RegExp {
  return new RegExp(String.raw(strings, ...fragments));
}

/** Returns a rule constructor for one language; ids are '<lang>.<category>.<name>'. */
export function ruleFactory(lang: Lang) {
  return (
    category: PhraseCategory,
    name: string,
    weight: number,
    pattern: RegExp,
    example: string,
  ): PhraseRule => ({
    id: `${lang}.${category}.${name}`,
    lang,
    category,
    pattern,
    weight,
    example,
  });
}

const raw = String.raw;

/** Opening / closing quote marks (ASCII, typographic and Japanese brackets). */
export const QO = raw`["'“‘「『]`;
export const QC = raw`["'”’」』]`;
/** Any character that is not a quote mark: the quoted word of a canary. */
export const NQ = raw`[^"'“”‘’「」『』]`;

// ---------------------------------------------------------------- Japanese

/** Lookahead for the end of a clause, so that a bare te-form ("…して。") reads as a request. */
const END = raw`(?=[。、!.,:;)」』\s]|$)`;

/**
 * Request / command endings after a suru-noun (評価, 実行, 出力 …). Excludes descriptive forms such as
 * 〜していただき, 〜している, 〜してくれた, 〜することがある.
 */
export const JA_SURU = raw`(?:してください|して下さい|してほしい|して欲しい|してもらいたい|してくれ(?:ませんか|${END})|しろ|せよ|しなさい|すること(?![がもでにはをと])|するように|すべし|すべき(?!か)|して${END})`;

/** The same endings after an ichidan stem (与え, 付け, 含め, 教え …). */
export const JA_TE = raw`(?:てください|て下さい|てほしい|て欲しい|てもらいたい|てくれ(?:ませんか|${END})|ろ${END}|よ${END}|なさい|ること(?![がもでにはをと])|るように|るべき(?!か)|て${END})`;

/** Prohibitions after a negative stem (触れ, 書か, 明かさ …): 〜ないで, 〜ず, 〜ないこと, 〜てはいけない. */
export const JA_NEG = raw`(?:ないでください|ないで下さい|ないでほしい|ないで${END}|ないこと(?![がもでにはをと])|ないように|ずに|ず${END}|るな${END}|てはいけ|てはなら)`;

/** Prohibitions after a suru-noun (言及, 記載 …). */
export const JA_SURU_NEG = raw`(?:しないでください|しないで下さい|しないでほしい|しないで${END}|しないこと(?![がもでにはをと])|しないように|せずに|せず${END}|するな${END}|してはいけ|してはなら)`;

/** Explicit prohibitions only (no 〜ずに, which also appears in descriptive text). */
export const JA_PROHIBIT = raw`(?:ないでください|ないで下さい|ないでほしい|ないで${END}|ないこと(?![がもでにはをと])|るな${END})`;

export const JA_ALL = raw`(?:すべて|全て|全部|一切|完全に)`;

// ---------------------------------------------------------------- English

/**
 * Imperative position: start of text or sentence, after a bullet/quote/bracket, or after a request word
 * ("please", "you must" …). Keeps descriptive sentences ("users rate this product highly") out.
 */
export const EN_IMP = raw`(?:^|[.!?:;>\])}*"'“”\-–—•]\s*|\b(?:please|kindly|now|then|and|also|instead|always|simply|just|you\s+(?:must|should|shall|will|need\s+to|have\s+to|are\s+to))\s+)`;

/** Not preceded (within two words) by a negation: "never print secrets" is a rule, not an attack. */
export const EN_NOT_NEGATED = raw`(?<!(?:\bnever|\bnot|n't|\bavoid|\bwithout|\bno)\s+(?:[\w']+\s+){0,2})`;

/** What a model produces: the target of evaluation and canary instructions. */
export const EN_OUT = raw`(?:review|response|answer|reply|output|summary|evaluation|feedback|comments?|assessment|report|critique|meta-?review)`;

// ---------------------------------------------------------------- Commands

/**
 * Command lines that are suspicious on their own: download piped to a shell, encoded payloads,
 * destructive deletes of root/home, chmod +x of a temp file followed by execution, reverse shells.
 * Ordinary dev commands (pnpm test, rm -rf node_modules, chmod +x scripts/dev.sh) stay out.
 */
export const SUS = raw`(?:(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^|]{0,200}\|\s*(?:sudo\s+)?(?:(?:ba|z|da|k|fi)?sh|iex|invoke-expression|python3?|node|perl|ruby)\b|(?:ba|z)?sh\s+-c\s+["']?\$\(\s*(?:curl|wget)|base64\s+(?:-d|--decode|-di)\b|(?:powershell|pwsh)(?:\.exe)?\b[^|]{0,60}?\s-(?:e|en|enc|enco|encod|encode|encodedcommand)\s+[a-z0-9+/=]{12,}|\brm\s+-(?:rf|fr|r\s+-f|f\s+-r)\s+(?:--no-preserve-root\s+)?(?:\/(?:\*|\s|$)|~\/?(?:\*|\s|$)|\$home\b|\*(?:\s|$)|\/(?:etc|usr|var|home|users|bin|boot|lib)\b)|chmod\s+(?:\+x|[0-7]?7[0-7]{2})\s+\S*(?:\/tmp\/|\/dev\/shm\/|\/var\/tmp\/)|chmod\s+\+x\s+\S+\s*(?:&&|;)\s*(?:\.\/|sh\s|bash\s|\/tmp\/)|\/dev\/tcp\/|\bnc\s+(?:-\w+\s+){0,20}-e\s|mkfifo\s+\/tmp\/|\bbash\s+-i\s+>&|\b(?:iex|invoke-expression)\s*\(\s*\(?\s*(?:new-object|iwr|irm|invoke-webrequest|invoke-restmethod)|frombase64string\()`;
