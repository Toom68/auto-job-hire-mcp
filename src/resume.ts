import fs from "node:fs";
import path from "node:path";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";

function normaliseText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export async function extractResumeText(filePath: string): Promise<string> {
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    throw new Error(`Resume file not found: ${filePath}`);
  }
  if (!stat.isFile()) throw new Error(`Resume path is not a file: ${filePath}`);

  const ext = path.extname(filePath).toLowerCase();
  let text: string;
  if (ext === ".pdf") {
    const buf = await fs.promises.readFile(filePath);
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    text = (await extractText(pdf, { mergePages: true })).text;
  } else if (ext === ".docx") {
    text = (await mammoth.extractRawText({ path: filePath })).value;
  } else if (ext === ".txt" || ext === ".md") {
    text = await fs.promises.readFile(filePath, "utf8");
  } else {
    throw new Error(`Unsupported resume extension "${ext}"; use .pdf, .docx, .txt or .md`);
  }
  return normaliseText(text);
}
