# Job Portal & Applicant Tracking System

A two-sided hiring platform. Candidates build profiles, upload resumes and apply to jobs.
Recruiters post jobs, rank applicants, schedule interviews and make offers. Admins approve
companies and jobs and manage the platform.

**Live demo:** https://job-portal-ats-two.vercel.app/

## Tech stack

React 19 (Vite) · Tailwind CSS 4 · TanStack Query · Zustand · Node.js · Express 5 · MongoDB (Mongoose) ·
JWT in httpOnly cookies · Nodemailer · Vercel (one project, two services)

## Architecture

```
React (client/) ──/api/*──▶ Express (server/) ──▶ MongoDB
                                  │
                                  ├──▶ File storage  (resumes: MongoDB by default, Cloudinary optional)
                                  ├──▶ SMTP          (verification, OTP, status, interview and alert emails)
                                  └──▶ Vercel Cron   (expire jobs, send job alerts)
```

## Features

- **Auth:** email and password with email verification, Google sign-in (candidates only), OTP password reset, change password
- **Roles:** candidate, recruiter and admin, enforced inside the database queries, not just the UI
- **Companies:** recruiters register a company and an admin must approve it before jobs can be posted. Editing the name, website or description re-opens the review and hides the live jobs until it is approved again
- **Jobs:** recruiter create, edit, close, reopen and delete; admin approval; public search with filters, pagination and sorting
- **Applications:** apply with a chosen resume, duplicate prevention, withdrawal, tracker with feedback from the recruiter
- **Pipeline:** applied, shortlisted, interview, offered, then hired, declined, rejected or withdrawn. Every change goes through one state machine on the server
- **Offers:** the candidate accepts or declines. Accepting reserves an opening, the job closes when the last one is filled, and anyone else still holding an offer is told the position is gone
- **Interviews:** the recruiter schedules, the candidate confirms or asks for another time
- **Recruiter tools:** ranked applicants by skill match, filters, CSV export, internal notes, resume download, funnel analytics
- **Candidate tools:** profile with completion score, resumes, saved jobs, job alerts by email, application tracker
- **Admin tools:** company and job review, user management (block, unblock, delete), platform analytics, audit log

## Security

- Ownership is checked inside every query. Other people's resources return 404 (no IDOR)
- A unique index on `{jobId, candidateId}` stops duplicate applications, even from simultaneous requests
- Stage changes use compare-and-swap updates, and an opening is reserved with one atomic update, so two people cannot take the last one
- Resumes are private: PDF or DOCX only, 2 MB, the file's real content is checked, and downloads use 5-minute signed links
- httpOnly cookies, bcrypt (cost 12), generic login errors, hashed one-time codes with attempt limits
- helmet, CORS allowlist, rate limiting, request key sanitizing, body size limit, validation on every route
- Field whitelists prevent mass assignment. Admin accounts cannot be created or changed through the API
- An audit log records approvals, blocks, deletes, stage changes and resume downloads

## Run locally

Requires Node.js 20+ and a MongoDB database (a free MongoDB Atlas cluster works).

```bash
git clone https://github.com/AdityaSohal/job-portal-ats.git
cd job-portal-ats
npm install
npm run install-all
cp server/.env.example server/.env      # Windows: copy server\.env.example server\.env
cp client/.env.example client/.env      # optional: only needed for the Google button
```

Fill in `server/.env`, then:

```bash
cd server
npm run seed:admin
npm run seed:jobs
npm run seed:apps
cd ..
npm run dev
```

Client: http://localhost:5173 · API: http://localhost:5000/api/health

### Environment variables (`server/.env`)

| Variable | Needed | Notes |
|---|---|---|
| `MONGO_URI` | yes | include the database name, for example `.../job-portal-ats?retryWrites=true&w=majority` |
| `JWT_SECRET` | yes | **at least 32 characters** |
| `OTP_SECRET` | yes | **at least 32 characters and different from `JWT_SECRET`**. The server refuses to start otherwise. Also signs resume download links |
| `CLIENT_URL` | yes in production | your site's address, no trailing slash |
| `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS`, `EMAIL_FROM` | for emails | with Gmail, `EMAIL_PASS` must be an App Password |
| `GOOGLE_CLIENT_ID` | for Google sign-in | the same value goes in `client/.env` as `VITE_GOOGLE_CLIENT_ID` |
| `STORAGE_PROVIDER` | no | `mongo` (default) stores resumes privately in your database. `cloudinary` uses Cloudinary |
| `CLOUDINARY_*` | only for Cloudinary | run `npm run check:cloudinary` to test the keys |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | for `seed:admin` | admins can only be created by that script |
| `CRON_SECRET` | for the daily job | the scheduler sends it as a Bearer token |
| `CRON_TIME_BUDGET_MS`, `ANALYTICS_TZ`, `EMAIL_TZ` | no | tuning options, see `server/.env.example` |

Generate a secret: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`

### Scripts (inside `server/`)

`npm test` · `npm run seed:admin` · `npm run seed:jobs` · `npm run seed:apps` · `npm run explain:search` · `npm run check:cloudinary` · `npm run db:reset -- --yes`

## Demo accounts

| Role | Email | Password |
|---|---|---|
| Admin | the `ADMIN_EMAIL` you seeded | the `ADMIN_PASSWORD` you seeded |
| Recruiter (approved company) | nimbus@demo.jobportal.test | Demo1234 |
| Recruiter (approved company) | orbit@demo.jobportal.test | Demo1234 |
| Candidate | cand2@demo.jobportal.test | Demo1234 |

Demo candidates are `cand1` to `cand12` @demo.jobportal.test. Their demo applications use placeholder
resumes, so a resume download only works for files uploaded through the app.

## API overview

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/register` `verify-email` `resend-verification` `login` `google` `logout` `forgot-password` `reset-password` · `GET /api/auth/me` |
| Account | `PATCH /api/account/password` |
| Public jobs | `GET /api/jobs` (keyword, location, work mode, type, experience, pay, skills, sort, pagination) · `GET /api/jobs/:id` |
| Recruiter jobs | `POST /api/jobs` · `GET /api/jobs/mine` · `GET /api/jobs/mine/:id` · `PATCH /api/jobs/:id` · `PATCH /api/jobs/:id/close` · `PATCH /api/jobs/:id/reopen` · `DELETE /api/jobs/:id` |
| Applicants | `GET /api/jobs/:id/applicants` (filters: `stage`, `q`, `skills`, `exp`, `minMatch`, `sort`) · `GET /api/jobs/:id/applicants/export` (CSV) |
| Company | `GET /api/companies/me` · `PATCH /api/companies/me` |
| Profile | `GET /api/profile/me` · `PUT /api/profile/me` · `POST /api/profile/resumes` · `PATCH` and `DELETE /api/profile/resumes/:id` · `GET /api/profile/resumes/:id/download` |
| Files | `GET /api/files/download?k&e&s` (signed link, expires after 5 minutes) |
| Applications (candidate) | `POST /api/applications` · `GET /api/applications/me` (filters: `stage`, `jobId`) · `GET /api/applications/me/summary` · `GET /api/applications/me/:id` · `PATCH /api/applications/:id/withdraw` · `PATCH /api/applications/:id/respond` |
| Applications (recruiter) | `GET /api/applications/:id` · `PATCH /api/applications/:id/stage` · `POST /api/applications/:id/notes` · `GET /api/applications/:id/resume` · `POST /api/applications/:id/interviews` |
| Interviews | `GET /api/interviews` · `PATCH /api/interviews/:id` `cancel` `complete` (recruiter) · `confirm` `request-reschedule` (candidate) |
| Saved jobs | `GET /api/saved-jobs` · `GET /api/saved-jobs/ids` · `POST /api/saved-jobs` · `DELETE /api/saved-jobs/:jobId` |
| Job alerts | `GET` and `POST /api/alerts` · `PATCH` and `DELETE /api/alerts/:id` |
| Recruiter analytics | `GET /api/analytics/recruiter/overview` · `GET /api/analytics/recruiter/jobs/:id/funnel` |
| Admin | `GET /api/admin/companies` · `PATCH /api/admin/companies/:id/approve` `reject` · `GET /api/admin/jobs` · `PATCH /api/admin/jobs/:id/approve` `reject` · `GET /api/admin/users` · `GET /api/admin/users/:id` · `PATCH /api/admin/users/:id/block` `unblock` · `DELETE /api/admin/users/:id` · `GET /api/admin/analytics/overview` · `GET /api/admin/audit-logs` |
| Scheduled | `GET /api/cron/daily` (needs `Authorization: Bearer <CRON_SECRET>`) |

## Application stages

| From | Recruiter can move to | Candidate can |
|---|---|---|
| applied | shortlisted, rejected | withdraw |
| shortlisted | interview, rejected | withdraw |
| interview | offered, rejected | withdraw |
| offered | rejected (withdraws the offer) | accept (hired) or decline |
| hired, rejected, withdrawn, declined | final | final |

## Deployment

One Vercel project with two services (see `vercel.json`): the Vite client and the Express server.
`/api/*` goes to the server and everything else to the client. Set the variables from
`server/.env.example` in the Vercel project settings, plus `VITE_GOOGLE_CLIENT_ID` if you use Google sign-in.
A daily cron job closes expired jobs and sends job alert emails. On Vercel's free plan it can run once a day.

## Known limitations

- Resumes are stored in MongoDB by default. That suits a portfolio project. Use Cloudinary or S3 for large volumes
- The company logo is a pasted link, not an upload
- Candidates cannot delete their own account or change their email themselves. An admin can delete an account
- Rate limits on public search and the global limit are kept in memory, so they are per server instance. The login, one-time code, apply and upload limits are shared through MongoDB
- Anyone who knows an email address can use up that account's 5 attempts for a one-time code. A new code can be requested after a minute
- Public search relies on jobs being hidden the moment their company is rejected or edited. Opening a single job and applying also check that the company is approved
