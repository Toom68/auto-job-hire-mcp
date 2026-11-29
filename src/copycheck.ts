import type { CopyIssue, CopyReport } from "./types.js";

const BUZZWORDS = [
  "passionate",
  "thrilled",
  "excited to apply",
  "leverage",
  "synergy",
  "dynamic",
  "fast-paced",
  "I want to work here because",
  "customer-focused",
  "hard-working individual",
  "delve",
  "esteemed",
  "I am writing to express",
  "I am confident that",
  "unwavering",
  "commitment to excellence",
  "team player",
  "go above and beyond",
  "valuable asset",
  "eager to contribute",
  "furthermore",
  "moreover",
  "additionally",
  "in today's",
  "tapestry",
  "realm",
  "embark",
  "foster",
  "showcase",
  "seamless",
  "robust",
  "meticulous",
  "spearheaded",
  "honed",
  "testament",
  "I would be a great fit",
  "aligns with",
  "invaluable",
  "strive",
  "cutting-edge",
  "game-changer",
  "navigate",
  "multifaceted",
  "enhance",
  "highly motivated",
  "results-driven",
  "detail-oriented",
  "proven track record",
  "hit the ground running",
  "exceed expectations",
  "perfect fit",
  "unique perspective",
  "strong communication skills",
  "make a meaningful impact",
  "ever-evolving",
  "utilize",
  "facilitate",
  "endeavor",
  "sincerely believe",
  "passion for excellence",
];

export const WRITING_GUIDE = `Write like a real person, not a cover-letter generator.
- Use plain words, first person, and contractions (I'm, I've, can't).
- Keep most form answers to 1-3 short sentences and match the size of the box.
- Use specific true facts from the profile: availability, distance, transport, or experience.
- Say why the job or location suits you in concrete terms.
- Sound like a normal young person filling it in on their phone: direct, friendly, awake.
- No buzzwords, corporate phrases, or claims like "passionate" unless backed by a fact.
- No em dashes, formal letter openings, or exclamation-mark enthusiasm.
- Do not invent experience, qualifications, availability, or other facts.
- Do not copy resume bullet points unless the field asks for a resume summary.
- No deliberate typos, slang, or tricks to fool a detector.
- If there is little to say, write something simple and honest instead of padding it.
- Answer the actual question first, then add one useful detail if it fits.
- Read it aloud: if it sounds like a brochure, rewrite it.`;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function comparableText(text: string): string {
  return text.toLowerCase().replace(/[‘’]/g, "'").replace(/[‐‑‒–—―]/g, "-");
}

function phrasePattern(phrase: string): RegExp {
  const p = comparableText(phrase);
  const escaped = escapeRegExp(p);
  const start = /^[a-z0-9]/.test(p) ? "\\b" : "";
  const end = /[a-z0-9]$/.test(p) ? "\\b" : "";
  return new RegExp(start + escaped + end, "i");
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function hasContraction(text: string): boolean {
  return /\b[a-z]+n't\b|\b[a-z]+['’](?:m|re|ve|ll|d|s)\b/i.test(text);
}

function averageSentenceWords(text: string): number {
  const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [];
  const counts = sentences.map((s) => wordCount(s)).filter((n) => n > 0);
  return counts.length ? counts.reduce((a, b) => a + b, 0) / counts.length : 0;
}

const COMMON_ADJECTIVES = new Set([
  "adaptable",
  "committed",
  "dedicated",
  "dependable",
  "driven",
  "eager",
  "energetic",
  "enthusiastic",
  "friendly",
  "hardworking",
  "honest",
  "motivated",
  "organised",
  "organized",
  "passionate",
  "punctual",
  "reliable",
  "responsible",
  "trustworthy",
]);

function adjectiveLike(word: string): boolean {
  const w = word.toLowerCase();
  return COMMON_ADJECTIVES.has(w) || /(ing|ive|ous|ful|able|ible|ent|ant|ic|al|ed)$/.test(w);
}

function ruleOfThreeList(text: string): string | undefined {
  const re = /\b([A-Za-z][A-Za-z-]*),\s+([A-Za-z][A-Za-z-]*),?\s+(?:and|&)\s+([A-Za-z][A-Za-z-]*)\b/g;
  for (const match of text.matchAll(re)) {
    const words = [match[1], match[2], match[3]];
    if (words.filter(adjectiveLike).length >= 2) return match[0];
  }
  return undefined;
}

function suggestsShortAnswer(label: string): boolean {
  const l = label.trim().toLowerCase();
  return (
    l.endsWith("?") ||
    /\b(why|tell us|brief|briefly|short answer|availability|anything else|additional information|about yourself|about you|what attracts|what interests|what excites|right for|question)\b/.test(l)
  );
}

export function checkCopy(text: string, opts: { fieldLabel?: string; maxLength?: number } = {}): CopyReport {
  let score = 0;
  const issues: CopyIssue[] = [];
  const words = wordCount(text);
  const add = (points: number, phrase: string, reason: string, suggestion: string) => {
    score += points;
    issues.push({ phrase, reason, suggestion });
  };

  const comparable = comparableText(text);
  for (const phrase of BUZZWORDS) {
    if (phrasePattern(phrase).test(comparable)) {
      add(10, phrase, "Common AI or application buzzword.", "Replace it with a plain, specific fact.");
    }
  }

  const dash = text.match(/[—–]/);
  if (dash) {
    add(8, dash[0], "Em/en dashes are a common AI writing tell in application answers.", "Use a comma or full stop instead.");
  }

  const exclamations = text.match(/!/g)?.length ?? 0;
  if (exclamations >= 2) {
    add(10, "!".repeat(Math.min(exclamations, 3)), "Multiple exclamation marks sound performative.", "Use calm, plain enthusiasm with at most one exclamation mark.");
  }

  if (words > 25 && !hasContraction(text)) {
    add(10, "no contractions", "Longer text without contractions often sounds formal or generated.", "Use natural contractions such as I'm, I've, or can't where appropriate.");
  }

  const avgSentenceWords = averageSentenceWords(text);
  if (avgSentenceWords > 30) {
    add(10, "long sentences", `Average sentence length is ${Math.round(avgSentenceWords)} words.`, "Split long sentences and keep most of them short.");
  }

  const trio = ruleOfThreeList(text);
  if (trio) {
    add(10, trio, "Rule-of-three adjective list sounds like generated copy.", "Choose one relevant trait and support it with a concrete example.");
  }

  if (opts.maxLength !== undefined && text.length > opts.maxLength) {
    add(12, `${text.length} characters`, `Text is longer than the ${opts.maxLength}-character field limit.`, "Shorten the answer so it fits the field.");
  }

  if (opts.fieldLabel && suggestsShortAnswer(opts.fieldLabel) && words > 120) {
    add(12, `${words} words`, "This is too long for a short-answer form field.", "Cut it to one to three short sentences.");
  }

  if (opts.fieldLabel && /^dear hiring manager\b/i.test(text.trim())) {
    add(15, "Dear Hiring Manager", "A formal letter opening does not fit a form answer.", "Answer the question directly instead.");
  }

  const aiMatch = text.match(/\bas an ai\b/i);
  if (aiMatch) {
    add(40, aiMatch[0], "The text explicitly says it was written by an AI.", "Never mention AI; write as the applicant using only true facts.");
  }

  const aiScore = Math.min(100, score);
  return { aiScore, verdict: aiScore >= 35 ? "revise" : "good", wordCount: words, issues };
}
