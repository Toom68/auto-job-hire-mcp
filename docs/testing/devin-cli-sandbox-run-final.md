## Sandbox test report

Mode was `sandbox`; nothing real was sent to any employer.

### Profile imported and saved

Imported `/tmp/ajh/fake-resume.txt` for **Test Applicant** and saved:

- Email: `test@example.com`
- Phone: `0400 000 000`
- Location: Springfield North
- Work rights: Australian citizen
- Availability: weekday afternoons after 3pm and all weekend
- Transport: own car
- Certification: Food Safety Handler certificate
- Work history: Fictional Burgers crew member; Springfield Community Garden volunteer
- Over 18: yes

Missing from the resume/profile, so not used: start date, date of birth, street address, state/postcode, education, references, and explicit driver’s licence status.

### Jobs found

Only two sandbox jobs were available:

1. **Crew Member – Burger Barn**, Springfield North — best match.
2. **Kitchen Hand – Sizzle**, Springfield South — second match, but skipped because its application form showed a captcha.

### Submitted application: Burger Barn

Status: **SUBMITTED**  
History time: `2026-11-29T15:05:18.608Z`  
Sandbox receipt time: `2026-11-29T15:05:18.083Z`

Exactly what the sandbox received:

```text
firstName: Test
lastName: Applicant
email: test@example.com
phone: 0400 000 000
availability: Mon, Tue, Wed, Thu, Fri, Sat, Sun
whyWorkHere: I want to work here because I like fast-paced customer service and I've done register, drive-thru and food prep before. I'm free after 3 on weekdays and all weekend, which fits your busy shifts.
over18: Yes
resume: fake-resume.txt, 362 bytes
```

The free-text answer passed `copy_check` with verdict `good`, AI score `0`, and no issues. Approval was automatic through the sandbox `test-auto` approval channel, then the application was submitted successfully.

### Skipped application: Sizzle Grill House

The Kitchen Hand form showed a captcha, so I skipped it as instructed and did not fill or submit it.

### Tool problems / observations

- No tool failures occurred.
- The sandbox search only returned two jobs, so there was no non-captcha alternative for the second application.
- `applications_history` only listed the submitted Burger Barn application; it did not record the captcha-skipped Sizzle application as a skipped/refused attempt.
