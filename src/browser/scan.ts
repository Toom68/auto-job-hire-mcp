import type { ClickTarget, FormField, PageSnapshot } from "../types.js";
import type { Session } from "./session.js";

interface FrameScanResult {
  seq: number;
  fields: FormField[];
  actions: ClickTarget[];
  warnings: string[];
  text: string;
}

function scanInPage(args: { prefix: string; filledIds: string[]; seqStart: number }): FrameScanResult {
  const w = window as unknown as { __ajhSeq?: number };
  w.__ajhSeq = Math.max(w.__ajhSeq ?? 0, args.seqStart);
  const h = {
    clean(s: string | null | undefined) {
      return (s ?? "").replace(/\s+/g, " ").trim();
    },
    txt(el: Element | null | undefined) {
      if (!el) return "";
      return h.clean(el instanceof HTMLElement ? el.innerText : el.textContent ?? "");
    },
    visible(el: Element) {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || style.opacity === "0") return false;
      return el.getClientRects().length > 0;
    },
    labelFor(el: Element) {
      const id = el.getAttribute("id");
      if (!id) return "";
      for (const label of Array.from(el.ownerDocument.querySelectorAll("label[for]"))) {
        if (label.getAttribute("for") === id) return h.txt(label);
      }
      return "";
    },
    labelledBy(el: Element) {
      const ids = h.clean(el.getAttribute("aria-labelledby")).split(/\s+/).filter(Boolean);
      const parts = ids.map((id) => h.txt(el.ownerDocument.getElementById(id))).filter(Boolean);
      return h.clean(parts.join(" "));
    },
    nearestPrecedingText(el: Element) {
      let cur: Element | null = el;
      for (let depth = 0; cur && depth < 4; depth++, cur = cur.parentElement) {
        let sib = cur.previousSibling;
        while (sib) {
          let t = "";
          if (sib.nodeType === Node.TEXT_NODE) t = h.clean(sib.textContent);
          else if (sib instanceof HTMLElement && !/^(SCRIPT|STYLE)$/.test(sib.tagName)) t = h.txt(sib);
          if (t) return t.slice(0, 140);
          sib = sib.previousSibling;
        }
      }
      return "";
    },
    legendFor(el: Element) {
      return h.txt(el.closest("fieldset")?.querySelector("legend") ?? null);
    },
    optionLabel(el: Element) {
      const direct = h.labelFor(el) || h.txt(el.closest("label")) || h.labelledBy(el) || h.clean(el.getAttribute("aria-label"));
      if (direct) return direct;
      let sib = el.nextSibling;
      while (sib) {
        const t = sib.nodeType === Node.TEXT_NODE ? h.clean(sib.textContent) : sib instanceof HTMLElement ? h.txt(sib) : "";
        if (t) return t;
        sib = sib.nextSibling;
      }
      return h.clean((el as HTMLInputElement).value) || h.clean(el.getAttribute("name"));
    },
    baseLabel(el: Element) {
      const direct = h.labelFor(el) || h.txt(el.closest("label")) || h.labelledBy(el) || h.clean(el.getAttribute("aria-label"));
      if (direct) return direct;
      if (el instanceof HTMLInputElement && el.type === "radio") {
        const combined = h.clean(`${h.legendFor(el)} ${h.optionLabel(el)}`);
        if (combined) return combined;
      }
      return h.clean(el.getAttribute("placeholder")) || h.clean(el.getAttribute("name")) || h.nearestPrecedingText(el) || "Unnamed field";
    },
    groupLabel(els: Element[]) {
      const first = els[0]!;
      return (
        h.legendFor(first) ||
        h.nearestPrecedingText(first) ||
        h.labelledBy(first) ||
        h.clean(first.getAttribute("aria-label")) ||
        h.clean(first.getAttribute("name")) ||
        h.optionLabel(first) ||
        "Unnamed field"
      );
    },
    sectionFor(el: Element) {
      const walker = el.ownerDocument.createTreeWalker(el.ownerDocument.documentElement, NodeFilter.SHOW_ELEMENT);
      let best = "";
      let node = walker.nextNode() as Element | null;
      while (node) {
        if (node === el) break;
        if (/^(H[1-4]|LEGEND)$/.test(node.tagName)) best = h.txt(node) || best;
        node = walker.nextNode() as Element | null;
      }
      return best || undefined;
    },
    controlType(el: Element): FormField["type"] {
      if (el instanceof HTMLTextAreaElement) return "textarea";
      if (el instanceof HTMLSelectElement) return "select";
      if (!(el instanceof HTMLInputElement)) return "other";
      const type = el.type.toLowerCase();
      if (type === "email" || type === "tel" || type === "number" || type === "date" || type === "file" || type === "radio" || type === "checkbox") return type;
      if (type === "text" || type === "search" || type === "url") return "text";
      return "other";
    },
    optText(option: HTMLOptionElement) {
      return h.clean(option.label || option.textContent || option.value);
    },
  };

  for (const el of Array.from(document.querySelectorAll("[data-ajh-id]"))) {
    el.removeAttribute("data-ajh-id");
    el.removeAttribute("data-ajh-opt");
  }

  const controls: HTMLElement[] = [];
  for (const el of Array.from(document.querySelectorAll("input,textarea,select"))) {
    if (!(el instanceof HTMLElement)) continue;
    if (el instanceof HTMLInputElement) {
      const type = el.type.toLowerCase();
      if (type === "hidden" || type === "submit" || type === "button" || type === "reset" || type === "image") continue;
    }
    controls.push(el);
  }

  const ordered: HTMLElement[][] = [];
  const byName = new Map<string, HTMLElement[]>();
  for (const el of controls) {
    const input = el instanceof HTMLInputElement ? el : undefined;
    const groupable = input && (input.type === "radio" || input.type === "checkbox") && input.name;
    if (!groupable) {
      ordered.push([el]);
      continue;
    }
    const key = `${input.type}:${input.name}`;
    let group = byName.get(key);
    if (!group) {
      group = [];
      byName.set(key, group);
      ordered.push(group);
    }
    group.push(el);
  }

  const fields: FormField[] = [];
  for (const group of ordered) {
    type Tagged = HTMLElement & { __ajhId?: string };
    const known = group.map((el) => (el as Tagged).__ajhId).find(Boolean);
    const id = known ?? `${args.prefix}f${(w.__ajhSeq = (w.__ajhSeq ?? 0) + 1)}`;
    group.forEach((el) => ((el as Tagged).__ajhId = id));
    const eligible = group.filter((el) => {
      if (el.matches(":disabled")) return false;
      return el instanceof HTMLInputElement && el.type === "file" ? true : h.visible(el);
    });
    if (!eligible.length) continue;
    const first = eligible[0]!;
    const type = h.controlType(first);
    const isChoiceGroup = (type === "radio" || type === "checkbox") && eligible.length > 1;
    const labels = eligible.map((el) => h.optionLabel(el));
    eligible.forEach((el, i) => {
      el.setAttribute("data-ajh-id", id);
      if (type === "radio" || type === "checkbox") el.setAttribute("data-ajh-opt", labels[i]!);
    });

    let value: string | boolean | string[] = "";
    let options: string[] | undefined;
    if (first instanceof HTMLSelectElement) {
      options = Array.from(first.options).map(h.optText);
      const selected = Array.from(first.selectedOptions);
      if (first.multiple) value = selected.map(h.optText);
      else value = selected[0] && selected[0].value !== "" ? h.optText(selected[0]) : "";
    } else if (type === "radio") {
      const checked = eligible.find((el) => el instanceof HTMLInputElement && el.checked);
      value = checked ? h.optionLabel(checked) : "";
      options = labels;
    } else if (type === "checkbox" && isChoiceGroup) {
      value = eligible.filter((el) => el instanceof HTMLInputElement && el.checked).map((el) => h.optionLabel(el));
      options = labels;
    } else if (type === "checkbox") {
      value = first instanceof HTMLInputElement ? first.checked : false;
    } else if (first instanceof HTMLInputElement && type === "file") {
      value = Array.from(first.files ?? []).map((file) => file.name).join(", ");
    } else if (first instanceof HTMLInputElement || first instanceof HTMLTextAreaElement) {
      value = first.value;
    }

    const maxLengthAttr = first.getAttribute("maxlength");
    const maxLength = maxLengthAttr === null ? undefined : Number(maxLengthAttr);
    const role = first.getAttribute("role");
    const combobox = role === "combobox" || first.hasAttribute("aria-autocomplete");
    if (combobox && type === "text" && !options) options = [];
    fields.push({
      id,
      type,
      label: isChoiceGroup || type === "radio" ? h.groupLabel(eligible) : h.baseLabel(first),
      name: first.getAttribute("name") || undefined,
      required: eligible.some((el) => el.hasAttribute("required") || el.getAttribute("aria-required") === "true"),
      placeholder: first.getAttribute("placeholder") || undefined,
      maxLength: maxLength !== undefined && Number.isFinite(maxLength) && maxLength > 0 ? maxLength : undefined,
      options,
      value,
      section: h.sectionFor(first),
    });
  }

  const actions: ClickTarget[] = [];
  const seenActions = new Set<string>();
  for (const el of Array.from(document.querySelectorAll("button, input[type=submit], input[type=button], a[href], [role=button]"))) {
    if (!(el instanceof HTMLElement) || !h.visible(el) || el.matches(":disabled") || el.getAttribute("aria-disabled") === "true") continue;
    const rawText = el instanceof HTMLInputElement ? el.value || el.getAttribute("aria-label") || el.textContent : el.textContent;
    const text = h.clean(rawText);
    if (!text || text.length > 40 || seenActions.has(text.toLowerCase())) continue;
    seenActions.add(text.toLowerCase());
    const submitControl = (el instanceof HTMLInputElement && el.type === "submit") || (el instanceof HTMLButtonElement && el.getAttribute("type")?.toLowerCase() === "submit");
    const form = el.closest("form");
    const formHasFilled = Boolean(
      form && Array.from(form.querySelectorAll("[data-ajh-id]")).some((field) => args.filledIds.includes(field.getAttribute("data-ajh-id") || "")),
    );
    actions.push({
      text,
      kind: el instanceof HTMLAnchorElement ? "link" : "button",
      submitsApplication: /submit|send( my)? application|finish|complete( application)?|confirm/i.test(text) || Boolean(submitControl && formHasFilled && !/^(next|continue|back|previous|proceed|save( and|&)? (continue|next)|next step)\b/i.test(text)),
    });
    if (actions.length >= 25) break;
  }

  const warnings: string[] = [];
  if (document.querySelector(".g-recaptcha, iframe[src*=recaptcha], .h-captcha, [class*=hcaptcha], iframe[src*=hcaptcha], .cf-turnstile, [class*=turnstile]")) {
    warnings.push("captcha detected - ask the user to solve it in the browser window");
  }
  if (document.querySelector("input[type=password]")) {
    warnings.push("login required - ask the user to log in in the browser window");
  }
  const validationSeen = new Set<string>();
  for (const el of Array.from(document.querySelectorAll("[aria-invalid=true], .error, .invalid-feedback, [role=alert]"))) {
    if (!(el instanceof HTMLElement) || !h.visible(el)) continue;
    const text = h.txt(el) || (el.hasAttribute("aria-invalid") ? `invalid field: ${h.baseLabel(el)}` : "");
    if (text && !validationSeen.has(text)) {
      validationSeen.add(text);
      warnings.push(`validation error: ${text.slice(0, 180)}`);
    }
  }
  const bodyText = h.txt(document.body);
  if (/\balready applied\b|\bapplication already (?:submitted|received)\b/i.test(bodyText)) {
    warnings.push("page says you may have already applied");
  }

  return { seq: w.__ajhSeq ?? 0, fields, actions, warnings, text: bodyText };
}

const reportedBlocked = new WeakMap<Session, WeakSet<object>>();

function emptyValue(value: FormField["value"]): boolean {
  return value === undefined || value === "" || value === false || (Array.isArray(value) && value.length === 0);
}

export async function scanPage(session: Session): Promise<PageSnapshot> {
  const frames = session.page.frames();
  const filledIds = Object.keys(session.values);
  const fields: FormField[] = [];
  const actions: ClickTarget[] = [];
  const actionSeen = new Set<string>();
  const scanWarnings: string[] = [];
  let text = "";

  for (let i = 0; i < frames.length; i++) {
    const prefix = i === 0 ? "" : `fr${i}-`;
    let result: FrameScanResult;
    try {
      result = await frames[i]!.evaluate(scanInPage, { prefix, filledIds, seqStart: session.idSeq ?? 0 });
      session.idSeq = Math.max(session.idSeq ?? 0, result.seq);
    } catch {
      continue;
    }
    fields.push(...result.fields);
    if (i === 0) text = result.text;
    scanWarnings.push(...result.warnings);
    for (const action of result.actions) {
      const key = action.text.toLowerCase();
      if (actionSeen.has(key) || actions.length >= 25) continue;
      actionSeen.add(key);
      actions.push(action);
    }
  }

  const warnings = [...new Set(scanWarnings)];
  let reported = reportedBlocked.get(session);
  if (!reported) {
    reported = new WeakSet<object>();
    reportedBlocked.set(session, reported);
  }
  for (const blocked of session.blockedRequests) {
    if (reported.has(blocked)) continue;
    reported.add(blocked);
    let origin = blocked.url;
    try {
      origin = new URL(blocked.url).origin;
    } catch {}
    warnings.push(`Blocked an attempt by the page to send your details to ${origin} - needs user approval (application_review)`);
  }

  const missingRequired = fields.filter((f) => f.required && emptyValue(f.value)).map((f) => f.label);
  for (const field of fields) session.fieldLabels[field.id] = field.label;
  const snapshot: PageSnapshot = {
    sessionId: session.id,
    url: session.page.url(),
    title: await session.page.title(),
    text: text.slice(0, 4000),
    fields,
    actions,
    missingRequired,
    warnings,
  };
  session.lastSnapshot = snapshot;
  return snapshot;
}
