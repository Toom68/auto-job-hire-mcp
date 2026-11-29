import http from "node:http";
import type { JobListing } from "../types.js";

export interface SandboxSubmission {
  jobId: string;
  at: string;
  fields: Record<string, string | string[]>;
  files: { field: string; filename: string; size: number }[];
}

interface SandboxJob {
  id: string;
  title: string;
  company: string;
  location: string;
  salary: string;
  employmentType: string;
  snippet: string;
  description: string;
  variant: 1 | 2 | 3 | 4 | 5;
}

interface SandboxHandle {
  url: string;
  close(): Promise<void>;
}

const jobs: SandboxJob[] = [
  {
    id: "burger-barn-crew",
    title: "Crew Member – Burger Barn",
    company: "Burger Barn",
    location: "Springfield North",
    salary: "$28–32 per hour",
    employmentType: "Casual",
    snippet: "Counter service, burgers, shakes and weekend shifts at a busy fictional burger joint.",
    description:
      "Burger Barn is looking for friendly crew members to greet customers, take orders, prepare burgers and keep the front counter clean. You will rotate between the register, fryer, assembly bench and dining room depending on the shift.\n\nNo experience is needed. We train new starters on food safety, allergen awareness and using the point-of-sale system. Shifts are mostly weeknights and weekends, so this role suits students or people looking for flexible casual hours.\n\nThe busiest periods are lunch, dinner and weekend evenings. Crew members are expected to follow cleaning checklists, tell a supervisor about low stock and help keep wait times short while still treating customers well.",
    variant: 1,
  },
  {
    id: "kmartish-retail",
    title: "Retail Assistant – Kmartish",
    company: "Kmartish",
    location: "Meadowbank West",
    salary: "$29.50 per hour",
    employmentType: "Part-time",
    snippet: "Help customers, restock shelves and keep departments tidy in a pretend discount store.",
    description:
      "Kmartish needs retail assistants to replenish stock, recover shelves, answer customer questions and help at the service desk. You will work across clothing, homewares and seasonal departments during busy trading periods.\n\nThe role involves standing for long periods, lifting cartons safely and working with a small team to finish stock tasks before opening. Training is provided, and reliable weekend availability is highly regarded.\n\nYou may also help with click-and-collect orders, price checks and simple merchandising changes. Supervisors give clear daily priorities, but you will need to manage your time and ask questions when a task is unclear.",
    variant: 2,
  },
  {
    id: "bean-there-barista",
    title: "Barista – Bean There",
    company: "Bean There Coffee",
    location: "Riverbend East",
    salary: "$30–34 per hour",
    employmentType: "Casual",
    snippet: "Make coffee, serve pastries and learn the ropes at a small imaginary neighbourhood cafe.",
    description:
      "Bean There Coffee is hiring junior baristas for morning and weekend shifts. Duties include taking orders, preparing espresso drinks, heating pastries, washing dishes and keeping the machine and bench areas clean.\n\nSome cafe experience is helpful but not essential if you are keen to learn. You will practise grinding, tamping, milk steaming and basic latte art alongside our senior barista, with extra shifts available during school holidays.\n\nMorning shifts start before opening, so punctuality matters. You will also help restock cups, milk and pastries, check dates on food items and follow the cafe cleaning roster at the end of each shift.",
    variant: 3,
  },
  {
    id: "boxco-picker",
    title: "Warehouse Picker – BoxCo",
    company: "BoxCo Logistics",
    location: "Northgate Industrial Estate",
    salary: "$31.20 per hour",
    employmentType: "Casual",
    snippet: "Pick and pack online orders in a fictional warehouse with day and afternoon shifts.",
    description:
      "BoxCo Logistics is looking for warehouse pickers to scan, pick and pack customer orders. The work includes using handheld scanners, moving trolleys, checking product codes and helping keep aisles clear and safe.\n\nYou must be comfortable with repetitive tasks, basic lifting and working to hourly targets. Safety boots are required, but all other equipment and training are supplied. Shifts usually run Monday to Friday, with some weekend overtime.\n\nPickers work in small teams and report damaged stock, incorrect labels or safety hazards straight away. Accuracy matters more than speed at first, and experienced team members shadow new starters during their first week.",
    variant: 4,
  },
  {
    id: "sizzle-kitchen-hand",
    title: "Kitchen Hand – Sizzle",
    company: "Sizzle Grill House",
    location: "Springfield South",
    salary: "$28.75 per hour",
    employmentType: "Casual",
    snippet: "Wash dishes, prep vegetables and support cooks in an invented suburban grill restaurant.",
    description:
      "Sizzle Grill House needs kitchen hands to keep the kitchen moving during dinner service. You will wash dishes, put away deliveries, prepare simple ingredients, clean benches and help chefs plate orders when it gets busy.\n\nThis is a fast-paced role with most shifts on Thursday to Sunday nights. No commercial kitchen experience is required, but punctuality, teamwork and following food safety instructions are essential.\n\nAt the end of service you will help clean equipment, sweep and mop floors, label leftovers and take out rubbish. The head chef shows new kitchen hands exactly what is needed before each shift.",
    variant: 5,
  },
  {
    id: "freshmart-checkout",
    title: "Checkout Operator – FreshMart",
    company: "FreshMart",
    location: "Lakeside Parade",
    salary: "$29.10 per hour",
    employmentType: "Part-time",
    snippet: "Scan groceries, help customers and pack bags at a completely made-up local supermarket.",
    description:
      "FreshMart is hiring checkout operators for afternoon and weekend shifts. You will scan groceries, process cash and card payments, pack bags carefully, tidy registers and help customers with simple questions.\n\nFull training is provided on the register, produce codes and store procedures. The role suits someone friendly, reliable and comfortable speaking with lots of different people during busy periods.\n\nCheckout operators also help with basket collection, basic price enquiries and keeping the front end clean. You will usually work with another team member nearby, especially during your first few weeks.",
    variant: 2,
  },
];

let running:
  | {
      server: http.Server;
      url: string;
      handle: SandboxHandle;
    }
  | undefined;
let starting: Promise<SandboxHandle> | undefined;
const submissions: SandboxSubmission[] = [];

function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function baseCss(): string {
  return `
    *{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;background:#f5f6f8;color:#20262e;line-height:1.5}
    .banner{background:#7a1f1f;color:#fff;font-weight:700;padding:.7rem 1rem;text-align:center}
    main{max-width:960px;margin:0 auto;padding:1.25rem}.card,form{background:#fff;border:1px solid #d8dde5;border-radius:10px;padding:1.25rem;margin:1rem 0;box-shadow:0 1px 2px #0001}
    a{color:#0c5aa6}.job{display:block;text-decoration:none;color:inherit}.job:hover{border-color:#7aa7d1}.muted{color:#5d6875}.button,button{display:inline-block;border:0;border-radius:7px;background:#1266b3;color:#fff;padding:.65rem 1rem;font-size:1rem;text-decoration:none;cursor:pointer}
    button.secondary{background:#687588}input:not([type=checkbox]):not([type=radio]),textarea,select{display:block;width:100%;max-width:560px;margin:.25rem 0 1rem;padding:.55rem;border:1px solid #aab4c0;border-radius:6px;font:inherit}
    textarea{min-height:110px}fieldset{border:1px solid #d8dde5;border-radius:8px;margin:0 0 1rem;padding:.8rem;max-width:560px}.checks{display:flex;flex-wrap:wrap;gap:.4rem 1rem}.checks label,.inline{display:inline-flex;align-items:center;gap:.35rem;margin:.2rem .6rem .2rem 0}
    [hidden]{display:none!important}.ats-frame{width:100%;min-height:850px;border:1px solid #c8d0da;border-radius:8px;background:#fff}.upload-wrap{position:relative;max-width:300px;min-height:52px;margin:.5rem 0 1rem}
    .upload-button{border:2px dashed #667789;border-radius:8px;padding:.9rem;text-align:center;background:#f0f4f8;color:#24313f;font-weight:700}.file-input{opacity:0;position:absolute;inset:0;width:100%;height:100%;cursor:pointer}
    .consent-row{display:flex;align-items:flex-start;gap:.5rem;max-width:560px;margin:1rem 0}.g-recaptcha{display:flex;align-items:center;gap:.7rem;width:304px;min-height:74px;border:1px solid #bababa;border-radius:4px;background:#f9f9f9;padding:0 14px;margin:1rem 0;box-shadow:0 1px 2px #0002}
    .g-recaptcha::before{content:"";width:24px;height:24px;border:2px solid #666;border-radius:2px;background:#fff}.g-recaptcha::after{content:"I'm not a robot"}.two-col{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:0 1rem}
  `;
}

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${baseCss()}</style></head>
<body><div class="banner">SANDBOX - fake jobs for testing auto-job-hire-mcp. Nothing here is real.</div><main>${body}</main></body>
</html>`;
}

function jobById(id: string): SandboxJob | undefined {
  return jobs.find((job) => job.id === id);
}

function listingFor(job: SandboxJob, base: string): JobListing {
  return {
    id: `sandbox-${job.id}`,
    source: "sandbox",
    title: job.title,
    company: job.company,
    location: job.location,
    url: `${base}/jobs/${job.id}`,
    salary: job.salary,
    employmentType: job.employmentType,
    snippet: job.snippet,
  };
}

const STOP_WORDS = new Set(["job", "jobs", "and", "the", "for", "near", "work", "part", "time", "casual", "or", "in"]);
const tokens = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !STOP_WORDS.has(t));

function filteredJobs(search: URLSearchParams, base: string): JobListing[] {
  const q = tokens(search.get("q") || "");
  const location = (search.get("location") || "").trim().toLowerCase();
  const area = tokens(location).filter((t) => !["north", "south", "east", "west", "central"].includes(t));
  return jobs
    .filter((job) => !q.length || q.some((t) => [job.title, job.company, job.snippet, job.description].some((text) => text.toLowerCase().includes(t))))
    .filter((job) => !area.length || area.some((t) => job.location.toLowerCase().includes(t)))
    .sort((a, b) => Number(b.location.toLowerCase().includes(location)) - Number(a.location.toLowerCase().includes(location)))
    .map((job) => listingFor(job, base));
}

function boardPage(url: URL): string {
  const q = esc(url.searchParams.get("q") || "");
  const location = esc(url.searchParams.get("location") || "");
  const cards = jobs
    .map(
      (job) => `<a class="job card" href="/jobs/${job.id}"><h2>${esc(job.title)}</h2>
<p><strong>${esc(job.company)}</strong> · ${esc(job.location)} · ${esc(job.employmentType)}</p>
<p>${esc(job.snippet)}</p><p class="muted">${esc(job.salary)}</p></a>`,
    )
    .join("");
  return page(
    "Springfield Jobs Board",
    `<h1>Springfield Jobs Board</h1>
<p class="muted">Entry-level roles from invented employers in invented suburbs.</p>
<form method="get" action="/" class="card"><div class="two-col"><div><label for="q">Search jobs</label><input id="q" name="q" value="${q}" placeholder="barista, warehouse, retail"></div>
<div><label for="location">Location</label><input id="location" name="location" value="${location}" placeholder="Springfield North"></div></div><button type="submit">Search</button></form>
${cards}`,
  );
}

function jobPage(job: SandboxJob): string {
  const paragraphs = job.description
    .split("\n\n")
    .map((paragraph) => `<p>${esc(paragraph)}</p>`)
    .join("");
  return page(
    job.title,
    `<article class="card"><p><a href="/">← Back to jobs</a></p><h1>${esc(job.title)}</h1>
<p><strong>${esc(job.company)}</strong> · ${esc(job.location)} · ${esc(job.employmentType)}</p><p><strong>Salary:</strong> ${esc(job.salary)}</p>
${paragraphs}<p><a class="button" href="/apply/${job.id}">Apply now</a></p></article>`,
  );
}

function formHeading(job: SandboxJob): string {
  return `<h1>Apply: ${esc(job.title)}</h1><p class="muted">${esc(job.company)} · ${esc(job.location)}</p>`;
}

function availabilityInputs(): string {
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    .map(
      (day) =>
        `<span class="inline"><input type="checkbox" id="availability-${day.toLowerCase()}" name="availability" value="${day}"><label for="availability-${day.toLowerCase()}">${day}</label></span>`,
    )
    .join("");
}

function variantOne(job: SandboxJob): string {
  return `${formHeading(job)}<form method="post" action="/apply/${job.id}" enctype="multipart/form-data">
<div class="two-col"><div><label for="firstName">First name</label><input id="firstName" name="firstName" type="text" autocomplete="given-name" required></div>
<div><label for="lastName">Last name</label><input id="lastName" name="lastName" type="text" autocomplete="family-name" required></div></div>
<div class="two-col"><div><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required></div>
<div><label for="phone">Phone</label><input id="phone" name="phone" type="tel" autocomplete="tel" required></div></div>
<fieldset><legend>Availability</legend><div class="checks">${availabilityInputs()}</div></fieldset>
<label for="whyWorkHere">Why do you want to work here?</label><textarea id="whyWorkHere" name="whyWorkHere" maxlength="500" required></textarea>
<label for="resume">Resume</label><input id="resume" type="file" name="resume" accept=".pdf,.doc,.docx,.txt" required>
<fieldset><legend>Are you 18 or over?</legend>
<span class="inline"><input type="radio" id="over18-yes" name="over18" value="Yes" required><label for="over18-yes">Yes</label></span>
<span class="inline"><input type="radio" id="over18-no" name="over18" value="No" required><label for="over18-no">No</label></span></fieldset>
<button type="submit">Submit application</button></form>`;
}

function variantTwo(job: SandboxJob): string {
  return `${formHeading(job)}<form method="post" action="/apply/${job.id}" id="applicationForm">
<section id="step1"><h2>Step 1 of 2: Your details</h2>
<label for="fullName">Full name</label><input id="fullName" name="fullName" type="text" autocomplete="name" required>
<label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required>
<label for="mobile">Mobile</label><input id="mobile" name="mobile" type="tel" autocomplete="tel" required>
<label for="suburb">Suburb</label><input id="suburb" name="suburb" type="text" required>
<button type="button" id="nextStep">Next</button></section>
<section id="step2" hidden><h2>Step 2 of 2: Experience</h2>
<label for="hearAbout">How did you hear about us?</label><select id="hearAbout" name="hearAbout" required><option value="">Choose one</option><option>Indeed</option><option>Seek</option><option>Friend</option><option>Walked past</option><option>Other</option></select>
<label for="experience">Tell us about any previous work experience</label><textarea id="experience" name="experience" required></textarea>
<fieldset><legend>Do you have your own transport?</legend>
<span class="inline"><input type="radio" id="transport-yes" name="transport" value="Yes" required><label for="transport-yes">Yes</label></span>
<span class="inline"><input type="radio" id="transport-no" name="transport" value="No" required><label for="transport-no">No</label></span></fieldset>
<button type="button" class="secondary" id="backStep">Back</button> <button type="submit">Submit application</button></section></form>
<script>
const step1=document.getElementById('step1');const step2=document.getElementById('step2');
document.getElementById('nextStep').addEventListener('click',()=>{step1.hidden=true;step2.hidden=false});
document.getElementById('backStep').addEventListener('click',()=>{step2.hidden=true;step1.hidden=false});
</script>`;
}

function variantThree(job: SandboxJob): string {
  return `<h1>Apply via HireHub ATS</h1><p class="muted">${esc(job.title)} at ${esc(job.company)}</p>
<iframe src="/embed/apply/${job.id}" class="ats-frame" title="HireHub application form"></iframe>`;
}

function embeddedVariantThree(job: SandboxJob): string {
  return `${formHeading(job)}<form method="post" action="/apply/${job.id}" enctype="multipart/form-data">
<label for="name">Name</label><input id="name" name="name" type="text" autocomplete="name" required>
<label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required>
<label for="phone">Phone</label><input id="phone" name="phone" type="tel" autocomplete="tel" required>
<fieldset><legend>Preferred shifts</legend><div class="checks">
<span class="inline"><input type="checkbox" id="shift-weekdays" name="preferredShifts" value="Weekdays"><label for="shift-weekdays">Weekdays</label></span>
<span class="inline"><input type="checkbox" id="shift-evenings" name="preferredShifts" value="Evenings"><label for="shift-evenings">Evenings</label></span>
<span class="inline"><input type="checkbox" id="shift-weekends" name="preferredShifts" value="Weekends"><label for="shift-weekends">Weekends</label></span></div></fieldset>
<label for="anythingElse">Anything else we should know?</label><textarea id="anythingElse" name="anythingElse"></textarea>
<label for="cv">CV</label><input id="cv" type="file" name="cv" accept=".pdf,.doc,.docx,.txt" required>
<button type="submit">Send application</button></form>`;
}

function variantFour(job: SandboxJob): string {
  return `${formHeading(job)}<form method="post" action="/apply/${job.id}" enctype="multipart/form-data">
<input name="fullName" type="text" placeholder="Full name" aria-label="Full name" autocomplete="name" required>
<input name="email" type="email" placeholder="Email address" aria-label="Email address" autocomplete="email" required>
<input name="phone" type="tel" placeholder="Phone number" aria-label="Phone number" autocomplete="tel" required>
<textarea name="aboutYou" placeholder="Tell us why you want this job" aria-label="Tell us why you want this job"></textarea>
<div class="upload-wrap"><div class="upload-button" aria-hidden="true">Upload resume</div><input class="file-input" type="file" name="resume" accept=".pdf,.doc,.docx,.txt" aria-label="Upload resume" required></div>
<div class="consent-row"><input type="checkbox" name="consent" value="agree" aria-label="I agree to the privacy policy and consent to a background check" required><span aria-hidden="true">I agree to the privacy policy and consent to a background check</span></div>
<button type="submit">Submit application</button></form>`;
}

function variantFive(job: SandboxJob): string {
  return `${formHeading(job)}<form method="post" action="/apply/${job.id}">
<label for="fullName">Full name</label><input id="fullName" name="fullName" type="text" autocomplete="name" required>
<label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required>
<label for="phone">Phone</label><input id="phone" name="phone" type="tel" autocomplete="tel" required>
<label for="whySizzle">Why do you want to work in a kitchen?</label><textarea id="whySizzle" name="whySizzle" required></textarea>
<div class="g-recaptcha" data-sitekey="fake"></div>
<button type="submit">Submit application</button></form>`;
}

function applyPage(job: SandboxJob): string {
  const variants = [variantOne, variantTwo, variantThree, variantFour, variantFive] as const;
  return page(`Apply - ${job.title}`, variants[job.variant - 1](job));
}

function notFoundPage(): string {
  return page("Not found", `<div class="card"><h1>404 - job not found</h1><p>That fictional job does not exist.</p><p><a href="/">Back to the job board</a></p></div>`);
}

function sendHtml(res: http.ServerResponse, status: number, html: string): void {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  res.end(html);
}

function sendJson(res: http.ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

function addField(fields: Record<string, string | string[]>, name: string, value: string): void {
  const existing = fields[name];
  if (existing === undefined) fields[name] = value;
  else if (Array.isArray(existing)) existing.push(value);
  else fields[name] = [existing, value];
}

function splitBuffer(input: Buffer, separator: Buffer): Buffer[] {
  const parts: Buffer[] = [];
  let start = 0;
  let index = input.indexOf(separator, start);
  while (index !== -1) {
    parts.push(input.subarray(start, index));
    start = index + separator.length;
    index = input.indexOf(separator, start);
  }
  parts.push(input.subarray(start));
  return parts;
}

function parseMultipart(
  body: Buffer,
  contentType: string,
): { fields: Record<string, string | string[]>; files: SandboxSubmission["files"] } {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const fields: Record<string, string | string[]> = {};
  const files: SandboxSubmission["files"] = [];
  if (!match) return { fields, files };
  const boundary = Buffer.from(`--${(match[1] || match[2]).trim()}`);
  const headerSeparator = Buffer.from("\r\n\r\n");
  for (const rawPart of splitBuffer(body, boundary).slice(1)) {
    if (rawPart.subarray(0, 2).toString("latin1") === "--") break;
    let part = rawPart;
    if (part.subarray(0, 2).toString("latin1") === "\r\n") part = part.subarray(2);
    if (part.subarray(part.length - 2).toString("latin1") === "\r\n") part = part.subarray(0, part.length - 2);
    const headerEnd = part.indexOf(headerSeparator);
    if (headerEnd < 0) continue;
    const headers = part.subarray(0, headerEnd).toString("utf8");
    const content = part.subarray(headerEnd + 4);
    const disposition = /^content-disposition:\s*form-data;([^\r\n]*)/im.exec(headers)?.[1];
    if (!disposition) continue;
    const name = /(?:^|;)\s*name="([^"]*)"/i.exec(disposition)?.[1];
    if (!name) continue;
    const filename = /(?:^|;)\s*filename="([^"]*)"/i.exec(disposition)?.[1];
    if (filename !== undefined) {
      if (filename) files.push({ field: name, filename, size: content.length });
    } else {
      addField(fields, name, content.toString("utf8"));
    }
  }
  return { fields, files };
}

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 10 * 1024 * 1024) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function parseSubmissionBody(
  req: http.IncomingMessage,
): Promise<{ fields: Record<string, string | string[]>; files: SandboxSubmission["files"] }> {
  const body = await readBody(req);
  const rawContentType = req.headers["content-type"] || "";
  if (rawContentType.toLowerCase().startsWith("multipart/form-data")) return parseMultipart(body, rawContentType);
  const fields: Record<string, string | string[]> = {};
  const params = new URLSearchParams(body.toString("utf8"));
  for (const [name, value] of params) addField(fields, name, value);
  return { fields, files: [] };
}

function displayName(fields: Record<string, string | string[]>): string {
  const first = (name: string): string => {
    const value = fields[name];
    return Array.isArray(value) ? value[0] || "" : value || "";
  };
  return first("firstName") || first("fullName") || first("name") || "applicant";
}

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const base = running?.url || "http://127.0.0.1";
  const url = new URL(req.url || "/", base);
  const path = url.pathname;

  if (req.method === "GET" && path === "/") {
    sendHtml(res, 200, boardPage(url));
    return;
  }
  if (path === "/api/jobs") {
    if (req.method !== "GET") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    sendJson(res, 200, filteredJobs(url.searchParams, base));
    return;
  }
  if (path === "/api/submissions") {
    if (req.method !== "GET") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    sendJson(res, 200, getSandboxSubmissions());
    return;
  }
  if (path === "/api/reset") {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    submissions.length = 0;
    sendJson(res, 200, { ok: true });
    return;
  }

  const jobMatch = /^\/jobs\/([^/]+)$/.exec(path);
  if (jobMatch && req.method === "GET") {
    const job = jobById(decodeURIComponent(jobMatch[1]));
    if (!job) {
      sendHtml(res, 404, notFoundPage());
      return;
    }
    sendHtml(res, 200, jobPage(job));
    return;
  }

  const embedMatch = /^\/embed\/apply\/([^/]+)$/.exec(path);
  if (embedMatch && req.method === "GET") {
    const job = jobById(decodeURIComponent(embedMatch[1]));
    if (!job || job.variant !== 3) {
      sendHtml(res, 404, notFoundPage());
      return;
    }
    sendHtml(res, 200, page(`HireHub application - ${job.title}`, embeddedVariantThree(job)));
    return;
  }

  const applyMatch = /^\/apply\/([^/]+)$/.exec(path);
  if (applyMatch) {
    const job = jobById(decodeURIComponent(applyMatch[1]));
    if (!job) {
      sendHtml(res, 404, notFoundPage());
      return;
    }
    if (req.method === "GET") {
      sendHtml(res, 200, applyPage(job));
      return;
    }
    if (req.method === "POST") {
      const parsed = await parseSubmissionBody(req);
      submissions.push({ jobId: job.id, at: new Date().toISOString(), fields: parsed.fields, files: parsed.files });
      sendHtml(
        res,
        200,
        page(
          "Application received",
          `<div class="card"><h1>Thanks ${esc(displayName(parsed.fields))}, your application has been received</h1><p class="muted">This is only a sandbox confirmation. No employer received anything.</p></div>`,
        ),
      );
      return;
    }
    sendHtml(res, 405, page("Method not allowed", `<div class="card"><h1>405 - method not allowed</h1></div>`));
    return;
  }

  sendHtml(res, 404, notFoundPage());
}

export async function startSandbox(port = 0): Promise<{ url: string; close(): Promise<void> }> {
  if (running) return running.handle;
  if (starting) return starting;
  starting = (async () => {
    const server = http.createServer((req, res) => {
      handleRequest(req, res).catch(() => {
        if (!res.headersSent) sendHtml(res, 500, page("Sandbox error", `<div class="card"><h1>Sandbox error</h1></div>`));
        else res.end();
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Sandbox did not bind a TCP port");
    const url = `http://127.0.0.1:${address.port}`;
    const instance = { server, url, handle: undefined as unknown as SandboxHandle };
    let closePromise: Promise<void> | undefined;
    instance.handle = {
      url,
      close() {
        if (!closePromise) {
          if (running === instance) running = undefined;
          closePromise = new Promise<void>((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
            server.closeIdleConnections();
          });
        }
        return closePromise;
      },
    };
    running = instance;
    return instance.handle;
  })();
  try {
    return await starting;
  } finally {
    starting = undefined;
  }
}

export function getSandboxUrl(): string | undefined {
  return running?.url;
}

export function getSandboxSubmissions(): SandboxSubmission[] {
  return submissions.map((submission) => ({
    ...submission,
    fields: { ...submission.fields },
    files: submission.files.map((file) => ({ ...file })),
  }));
}
