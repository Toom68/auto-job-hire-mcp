export type Mode = "sandbox" | "dry-run" | "live";

export interface WorkHistoryItem {
  employer: string;
  title: string;
  location?: string;
  start?: string;
  end?: string;
  summary?: string;
}

export interface EducationItem {
  school: string;
  qualification?: string;
  year?: string;
}

export interface Reference {
  name: string;
  relationship?: string;
  phone?: string;
  email?: string;
}

export interface Profile {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  city?: string;
  state?: string;
  postcode?: string;
  country?: string;
  address?: string;
  dateOfBirth?: string;
  over18?: boolean;
  workRights?: string;
  hasTransport?: boolean;
  driversLicence?: boolean;
  availability?: string;
  hoursWanted?: string;
  startDate?: string;
  desiredRoles?: string[];
  skills?: string[];
  certifications?: string[];
  languages?: string[];
  workHistory?: WorkHistoryItem[];
  education?: EducationItem[];
  references?: Reference[];
  aboutMe?: string;
  /** Free-form extra facts the AI may use when answering questions (e.g. "can work weekends"). */
  notes?: string[];
  /** Absolute path of the resume file to upload in file fields. */
  resumePath?: string;
  /** Plain-text resume content extracted on import. */
  resumeText?: string;
}

export interface JobListing {
  id: string;
  source: string;
  title: string;
  company: string;
  location: string;
  url: string;
  salary?: string;
  postedAt?: string;
  employmentType?: string;
  snippet?: string;
}

export interface SearchQuery {
  query: string;
  location?: string;
  radiusKm?: number;
  limit?: number;
  sources?: string[];
  country?: string;
}

export interface SearchProvider {
  name: string;
  /** Whether the provider can be used right now (e.g. API keys present). */
  available(): boolean;
  /** Human readable reason when unavailable. */
  unavailableReason?(): string;
  search(q: SearchQuery): Promise<JobListing[]>;
}

export type FieldType =
  | "text"
  | "email"
  | "tel"
  | "number"
  | "date"
  | "textarea"
  | "select"
  | "radio"
  | "checkbox"
  | "file"
  | "other";

export interface FormField {
  /** Stable id assigned by the scanner, e.g. "f3" or "fr1-f2" for frames. */
  id: string;
  type: FieldType;
  label: string;
  name?: string;
  required: boolean;
  placeholder?: string;
  maxLength?: number;
  /** Option labels for select / radio / checkbox groups. */
  options?: string[];
  value?: string | boolean | string[];
  /** Short hint about where the field sits, e.g. its section heading. */
  section?: string;
}

export interface ClickTarget {
  /** Visible text of a button/link. */
  text: string;
  kind: "button" | "link";
  /** True if clicking it would (probably) submit the application. */
  submitsApplication: boolean;
}

export interface PageSnapshot {
  sessionId: string;
  url: string;
  title: string;
  /** Visible page text (job description etc.), truncated. */
  text: string;
  fields: FormField[];
  actions: ClickTarget[];
  /** Required fields that are still empty. */
  missingRequired: string[];
  /** Detected blockers such as captcha or login walls. */
  warnings: string[];
}

export interface ApplicationRecord {
  id: string;
  url: string;
  title: string;
  company?: string;
  status: "opened" | "reviewed" | "approved" | "submitted" | "unknown" | "refused" | "failed" | "closed";
  mode: Mode;
  at: string;
  values?: Record<string, unknown>;
  confirmationText?: string;
  note?: string;
}

export interface CopyIssue {
  phrase: string;
  reason: string;
  suggestion?: string;
}

export interface CopyReport {
  /** 0 (sounds like a person) .. 100 (obviously AI). */
  aiScore: number;
  verdict: "good" | "revise";
  wordCount: number;
  issues: CopyIssue[];
}
