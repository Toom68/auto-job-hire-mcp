import { describe, expect, it } from "vitest";
import { checkCopy, WRITING_GUIDE } from "./copycheck.js";

describe("checkCopy", () => {
  it("scores a short plain answer as human-sounding", () => {
    const report = checkCopy("I live 5 minutes away and I'm free most afternoons and weekends. I worked at a cafe for a year so I'm used to busy shifts.");
    expect(report.aiScore).toBeLessThan(20);
    expect(report.verdict).toBe("good");
    expect(report.issues).toEqual([]);
  });

  it("scores a typical buzzword-heavy ChatGPT cover paragraph as revision-needed", () => {
    const text = "I am writing to express my sincere interest in the Retail Assistant position. As a passionate, motivated, and dedicated team player, I am confident that my dynamic skill set and unwavering commitment to excellence would make me a valuable asset to your esteemed organisation. I am eager to contribute to your fast-paced environment, leverage my robust communication skills, and go above and beyond to foster seamless customer experiences. Furthermore, I would be a great fit for this exciting opportunity.";
    const report = checkCopy(text);
    expect(report.aiScore).toBeGreaterThanOrEqual(60);
    expect(report.verdict).toBe("revise");
    expect(report.issues.some((i) => i.phrase === "passionate")).toBe(true);
    expect(report.issues.some((i) => i.phrase.includes("passionate, motivated, and dedicated"))).toBe(true);
  });

  it("flags punctuation and style tells", () => {
    const report = checkCopy("I'm reliable — really!! I can start right away!");
    expect(report.issues.some((i) => i.phrase === "—")).toBe(true);
    expect(report.issues.some((i) => i.reason.includes("exclamation"))).toBe(true);
  });

  it("flags long formal text without contractions", () => {
    const report = checkCopy(
      "I have worked in customer service for one year and I am available on weekends. I am careful with instructions and I always arrive on time for shifts.",
    );
    expect(report.issues.some((i) => i.phrase === "no contractions")).toBe(true);
  });

  it("flags overlong answers and formal letter openings in form fields", () => {
    const longAnswer = `Dear Hiring Manager, ${Array.from({ length: 121 }, (_, i) => `word${i}`).join(" ")}`;
    const report = checkCopy(longAnswer, { fieldLabel: "Why do you want to work here?", maxLength: 100 });
    expect(report.issues.some((i) => i.reason.includes("character field limit"))).toBe(true);
    expect(report.issues.some((i) => i.reason.includes("short-answer"))).toBe(true);
    expect(report.issues.some((i) => i.phrase === "Dear Hiring Manager")).toBe(true);
  });

  it("strongly penalises text that says it was written by AI", () => {
    const report = checkCopy("As an AI, I can help write this application.");
    expect(report.aiScore).toBeGreaterThanOrEqual(35);
    expect(report.verdict).toBe("revise");
    expect(report.issues.some((i) => i.phrase.toLowerCase() === "as an ai")).toBe(true);
  });
});

describe("WRITING_GUIDE", () => {
  it("contains the core writing constraints", () => {
    expect(WRITING_GUIDE).toMatch(/plain words/i);
    expect(WRITING_GUIDE).toMatch(/contractions/i);
    expect(WRITING_GUIDE).toMatch(/availability/i);
    expect(WRITING_GUIDE).toMatch(/Do not invent/i);
    expect(WRITING_GUIDE).toMatch(/buzzwords/i);
  });
});
