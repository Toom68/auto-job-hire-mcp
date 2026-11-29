Done. Sandbox mode confirmed; nothing real was sent to an employer.

## Submitted applications

### 1. Crew Member – Burger Barn
Status: **SUBMITTED**  
History time: `2026-11-29T14:32:59.935Z`

Sent:
- First name: `Test`
- Last name: `Applicant`
- Email: `test@example.com`
- Phone: `0400 000 000`
- Availability: `Mon, Tue, Wed, Thu, Fri, Sat, Sun`
- Why do you want to work here?:
  > I've done crew work before at Fictional Burgers, so I know the register, drive-thru, cleaning and food prep. I'm free weeknights after 3pm and weekends, which fits your busy shifts.
- Are you 18 or over?: `Yes`
- Resume attached: `fake-resume.txt` — 362 bytes

Copy check: **good**, no issues.

### 2. Barista – Bean There
Status: **SUBMITTED**  
History time: `2026-11-29T14:33:00.635Z`

Sent:
- Name: `Test Applicant`
- Email: `test@example.com`
- Phone: `0400 000 000`
- Preferred shifts: `Weekdays, Weekends`
- Anything else we should know?:
  > I'm available weekdays after 3pm and all weekend. I've worked in fast food before, so I'm used to cleaning, food prep and helping customers, and I'm happy to learn coffee.
- CV attached: `fake-resume.txt` — 362 bytes

Copy check: **good**, no issues.

## Skipped

### Kitchen Hand – Sizzle
Skipped because the application form showed a **captcha**, per your instruction. No application data was filled or sent for this job.

## Tool problems / notes

- `jobs_search` with `location: "Springfield North"` was too narrow: even an empty query returned only Burger Barn. Running an empty sandbox query without the location filter exposed all six sandbox jobs.
- Only one exact crew/fast-food result was available near Springfield North, so after Sizzle was skipped for captcha, Bean There was used as the next-best food-service job.
- The resume did not provide a start date, state, postcode, or driver’s licence status, so those were omitted rather than invented.
- Approval was automatic because the sandbox approval channel is `test-auto`; no manual approval click was needed.
