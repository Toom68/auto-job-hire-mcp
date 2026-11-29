import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { Frame, Locator, Page } from "playwright";
import type { CopyReport, FieldType, Profile } from "../types.js";
import { checkCopy } from "../copycheck.js";
import { documentsDir } from "../store.js";
import type { Session } from "./session.js";
import { scanPage } from "./scan.js";

const UPLOAD_ERROR = "Uploads are limited to your imported resume / files in JOBHIRE_HOME/documents";
const SUBMIT_TEXT_RE = /submit|send( my)? application|finish|complete( application)?|confirm/i;
const NAV_TEXT_RE = /^(next|continue|back|previous|proceed|save( and|&)? (continue|next)|next step)\b/i;
const TEXT_TYPES = new Set<FieldType>(["text", "textarea", "email", "tel", "number", "date"]);

interface MemberInfo {
  tag: string;
  inputType: string;
  role: string;
  ariaAutocomplete: string;
  multiple: boolean;
  value: string;
  opt: string;
  selectOptions: { label: string; value: string; index: number }[];
}

interface Target {
  id: string;
  frame: Frame;
  locator: Locator;
  infos: MemberInfo[];
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function frameIndexFor(fieldId: string): number {
  const match = /^fr(\d+)-/.exec(fieldId);
  return match ? Number(match[1]) : 0;
}

function fieldSelector(fieldId: string): string {
  return `[data-ajh-id="${fieldId.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"]`;
}

async function getInfos(locator: Locator): Promise<MemberInfo[]> {
  return (await locator.evaluateAll((els) =>
    els.map((el) => {
      const input = el instanceof HTMLInputElement ? el : undefined;
      const select = el instanceof HTMLSelectElement ? el : undefined;
      return {
        tag: el.tagName.toLowerCase(),
        inputType: input?.type.toLowerCase() ?? "",
        role: el.getAttribute("role") ?? "",
        ariaAutocomplete: el.getAttribute("aria-autocomplete") ?? "",
        multiple: select?.multiple ?? false,
        value: input?.value ?? "",
        opt: el.getAttribute("data-ajh-opt") ?? "",
        selectOptions: select
          ? Array.from(select.options).map((option, index) => ({
              label: (option.label || option.textContent || option.value).replace(/\s+/g, " ").trim(),
              value: option.value,
              index,
            }))
          : [],
      };
    }),
  )) as MemberInfo[];
}

async function locate(session: Session, fieldId: string): Promise<Target | null> {
  const frame = session.page.frames()[frameIndexFor(fieldId)];
  if (!frame) return null;
  const locator = frame.locator(fieldSelector(fieldId));
  try {
    if ((await locator.count()) === 0) return null;
    return { id: fieldId, frame, locator, infos: await getInfos(locator) };
  } catch {
    return null;
  }
}

function sameLabel(a: string | undefined, b: string | undefined): boolean {
  return Boolean(a && b && a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase());
}

async function resolveTarget(session: Session, requestedId: string): Promise<Target | null> {
  if (!session.lastSnapshot) await scanPage(session);
  const existing = await locate(session, requestedId);
  if (existing) return existing;

  const wantedLabel = session.fieldLabels[requestedId];
  await scanPage(session);
  if (wantedLabel) {
    const match = session.lastSnapshot?.fields.find((f) => sameLabel(f.label, wantedLabel));
    if (match) {
      const rematched = await locate(session, match.id);
      if (rematched) return rematched;
    }
  }
  return locate(session, requestedId);
}

function inferType(info: MemberInfo): FieldType {
  if (info.tag === "textarea") return "textarea";
  if (info.tag === "select") return "select";
  if (info.inputType === "email" || info.inputType === "tel" || info.inputType === "number" || info.inputType === "date" || info.inputType === "file" || info.inputType === "radio" || info.inputType === "checkbox") {
    return info.inputType;
  }
  if (info.inputType === "text" || info.inputType === "search" || info.inputType === "url") return "text";
  return "other";
}

function matchIndex(labels: string[], wanted: string): number {
  const needle = wanted.replace(/\s+/g, " ").trim();
  let index = labels.findIndex((label) => label.trim() === needle);
  if (index !== -1) return index;
  const lower = needle.toLowerCase();
  index = labels.findIndex((label) => label.trim().toLowerCase() === lower);
  if (index !== -1 || !lower) return index;
  return labels.findIndex((label) => {
    const candidate = label.trim().toLowerCase();
    return Boolean(candidate) && (candidate.includes(lower) || lower.includes(candidate));
  });
}

function validUploadPath(value: string, profile: Profile | null): string | undefined {
  if (value === "resume") return profile?.resumePath;
  const root = path.resolve(documentsDir());
  const resolved = path.resolve(value);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return undefined;
  return resolved;
}

async function clickComboboxOption(session: Session, frame: Frame, value: string): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 400));
  const wanted = value.trim().toLowerCase();
  if (!wanted) return;
  const frames = [frame, ...session.page.frames().filter((f) => f !== frame)];
  for (const fr of frames) {
    const options = fr.locator("[role=option]");
    const count = Math.min(await options.count().catch(() => 0), 25);
    for (let i = 0; i < count; i++) {
      const option = options.nth(i);
      const text = ((await option.textContent().catch(() => "")) ?? "").replace(/\s+/g, " ").trim();
      if (text.toLowerCase().includes(wanted) && (await option.isVisible().catch(() => false))) {
        await option.click().catch(() => {});
        return;
      }
    }
  }
}

async function fillTarget(session: Session, target: Target, value: string | boolean | string[], profile: Profile | null): Promise<void> {
  const first = target.infos[0];
  if (!first) throw new Error("Field not found");
  const snapshotField = session.lastSnapshot?.fields.find((f) => f.id === target.id);
  let type = inferType(first);
  if (type === "other" && snapshotField) type = snapshotField.type;

  if (TEXT_TYPES.has(type)) {
    const text = String(value);
    await target.locator.first().fill(text);
    if (first.role === "combobox" || first.ariaAutocomplete) await clickComboboxOption(session, target.frame, text);
    return;
  }

  if (type === "select") {
    const labels = first.selectOptions.map((o) => o.label);
    if (Array.isArray(value)) {
      if (!first.multiple) throw new Error("This select does not accept multiple values");
      const indexes = value.map((wanted) => {
        const index = matchIndex(labels, wanted);
        if (index === -1) throw new Error(`No option matching "${wanted}"`);
        return index;
      });
      await target.locator.first().selectOption(indexes.map((index) => ({ index })));
    } else {
      if (typeof value !== "string") throw new Error("Select values must be a string or string[]");
      const index = matchIndex(labels, value);
      if (index === -1) throw new Error(`No option matching "${value}"`);
      await target.locator.first().selectOption([{ index }]);
    }
    return;
  }

  if (type === "radio") {
    if (typeof value !== "string") throw new Error("Radio values must be an option label");
    const labels = target.infos.map((info) => info.opt || info.value);
    const index = matchIndex(labels, value);
    if (index === -1) throw new Error(`No option matching "${value}"`);
    await target.locator.nth(index).check();
    return;
  }

  if (type === "checkbox") {
    if (Array.isArray(value)) {
      const labels = target.infos.map((info) => info.opt || info.value);
      const chosen = new Set<number>();
      for (const wanted of value) {
        const index = matchIndex(labels, wanted);
        if (index === -1) throw new Error(`No option matching "${wanted}"`);
        chosen.add(index);
      }
      for (let i = 0; i < target.infos.length; i++) {
        if (chosen.has(i)) await target.locator.nth(i).check();
        else await target.locator.nth(i).uncheck();
      }
    } else {
      if (target.infos.length > 1) throw new Error("Checkbox groups expect string[] values");
      if (typeof value !== "boolean") throw new Error("Single checkboxes expect boolean values");
      if (value) await target.locator.first().check();
      else await target.locator.first().uncheck();
    }
    return;
  }

  if (type === "file") {
    if (typeof value !== "string") throw new Error("File values must be \"resume\" or a path");
    const filePath = validUploadPath(value, profile);
    if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) throw new Error(UPLOAD_ERROR);
    const sha256 = createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
    await target.locator.first().setInputFiles(filePath);
    session.attachments = session.attachments.filter((a) => a.fieldId !== target.id);
    session.attachments.push({ fieldId: target.id, path: filePath, sha256 });
    return;
  }

  throw new Error(`Unsupported field type "${type}"`);
}

export async function fillFields(
  session: Session,
  values: { fieldId: string; value: string | boolean | string[] }[],
  profile: Profile | null,
): Promise<{ results: { fieldId: string; ok: boolean; error?: string }[]; copyWarnings: { fieldId: string; report: CopyReport }[] }> {
  delete session.approval;
  const results: { fieldId: string; ok: boolean; error?: string }[] = [];
  const copyWarnings: { fieldId: string; report: CopyReport }[] = [];

  for (const item of values) {
    try {
      const target = await resolveTarget(session, item.fieldId);
      if (!target) throw new Error("Field not found");
      const snapshotField = session.lastSnapshot?.fields.find((f) => f.id === target.id);
      const type = snapshotField?.type ?? (target.infos[0] ? inferType(target.infos[0]) : "other");
      if (typeof item.value === "string" && (type === "text" || type === "textarea") && item.value.trim().split(/\s+/).filter(Boolean).length > 8) {
        const report = checkCopy(item.value, { fieldLabel: snapshotField?.label ?? session.fieldLabels[target.id], maxLength: snapshotField?.maxLength });
        if (report.verdict === "revise") copyWarnings.push({ fieldId: item.fieldId, report });
      }
      await fillTarget(session, target, item.value, profile);
      if (target.id !== item.fieldId) delete session.values[item.fieldId];
      session.values[target.id] = item.value;
      if (snapshotField?.label) session.fieldLabels[target.id] = snapshotField.label;
      results.push({ fieldId: item.fieldId, ok: true });
    } catch (err) {
      results.push({ fieldId: item.fieldId, ok: false, error: errMessage(err) });
    }
  }

  return { results, copyWarnings };
}

interface ClickCandidate {
  frame: Frame;
  locator: Locator;
  text: string;
  submitControl: boolean;
  formHasFilled: boolean;
}

async function findClickable(session: Session, wanted: string, partial: boolean): Promise<ClickCandidate | null> {
  const needle = wanted.replace(/\s+/g, " ").trim().toLowerCase();
  const selector = "button, input[type=submit], input[type=button], a[href], [role=button]";
  for (const frame of session.page.frames()) {
    const items = frame.locator(selector);
    const count = await items.count().catch(() => 0);
    for (let i = 0; i < count; i++) {
      const locator = items.nth(i);
      if (!(await locator.isVisible().catch(() => false))) continue;
      const meta = await locator
        .evaluate((el, filledIds) => {
          const text = ((el instanceof HTMLInputElement ? el.value || el.getAttribute("aria-label") || el.textContent : el.textContent) ?? "").replace(/\s+/g, " ").trim();
          const submitControl = (el instanceof HTMLInputElement && el.type === "submit") || (el instanceof HTMLButtonElement && el.getAttribute("type")?.toLowerCase() === "submit");
          const form = el.closest("form");
          const formHasFilled = Boolean(
            form && Array.from(form.querySelectorAll("[data-ajh-id]")).some((field) => filledIds.includes(field.getAttribute("data-ajh-id") || "")),
          );
          const disabled = el.matches(":disabled") || el.getAttribute("aria-disabled") === "true";
          return { text, submitControl, formHasFilled, disabled };
        }, Object.keys(session.values))
        .catch(() => undefined);
      if (!meta || meta.disabled || !meta.text) continue;
      const text = meta.text.toLowerCase();
      if (partial ? text.includes(needle) : text === needle) {
        return { frame, locator, text: meta.text, submitControl: meta.submitControl, formHasFilled: meta.formHasFilled };
      }
    }
  }
  return null;
}

async function waitForSettle(page: Page, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  await page.waitForLoadState("load", { timeout: timeoutMs }).catch(() => {});
  const remaining = deadline - Date.now();
  if (remaining > 0) await page.waitForLoadState("networkidle", { timeout: remaining }).catch(() => {});
}

async function clickAndSettle(session: Session, frame: Frame, locator: Locator, timeoutMs: number): Promise<void> {
  const controller = new AbortController();
  const deadline = Date.now() + timeoutMs;
  const watchNavigation = (promise: Promise<unknown>) =>
    new Promise<boolean>((resolve) => {
      promise.then(() => resolve(true), () => {});
    });
  const options = { waitUntil: "load" as const, timeout: timeoutMs, signal: controller.signal };
  const navigations = [watchNavigation(frame.waitForNavigation(options))];
  if (frame !== session.page.mainFrame()) navigations.push(watchNavigation(session.page.waitForNavigation(options)));
  const navigation = Promise.race(navigations);
  let fallbackTimer: NodeJS.Timeout | undefined;
  const fallback = new Promise<boolean>((resolve) => {
    fallbackTimer = setTimeout(() => resolve(false), Math.min(1_000, timeoutMs));
  });
  await locator.click();
  await Promise.race([navigation, fallback]);
  if (fallbackTimer) clearTimeout(fallbackTimer);
  controller.abort();
  const remaining = deadline - Date.now();
  if (remaining > 0) await waitForSettle(session.page, remaining);
}

export async function clickAction(session: Session, text: string): Promise<{ ok: boolean; error?: string }> {
  if (!text.trim()) return { ok: false, error: "Button/link text is empty" };
  const target = (await findClickable(session, text, false)) ?? (await findClickable(session, text, true));
  if (!target) return { ok: false, error: `No visible button or link matching "${text}"` };
  if (SUBMIT_TEXT_RE.test(target.text) || (target.submitControl && target.formHasFilled && !NAV_TEXT_RE.test(target.text))) {
    return { ok: false, error: "That looks like the final submit button. Use application_review then application_submit." };
  }
  try {
    await clickAndSettle(session, target.frame, target.locator, 8_000);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: errMessage(err) };
  }
}
