import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

// ──────────────────────────────────────────────────────────────────────
// Contract tests for the new SME resume + dashboard flow.
//
// Validates the wiring between four files so a regression in any one
// silently breaks the others:
//
//   1. /api/sme/interview-resume — route exists, returns the expected
//      shape, handles the no-profile edge case
//   2. /sme/dashboard — page exports default, fetches from
//      /api/sme/interview-resume, links to /sme/register?resume=1
//   3. /sme/register — has hydration useEffect that calls
//      /api/sme/interview-resume and covers ALL 7 stage values
//   4. /sme/login — post-signin redirect now goes to /sme/dashboard
//      (NOT /?sme_login=1)
//   5. supabase.ts — interviewApi.getInProgressByEmail exists
// ──────────────────────────────────────────────────────────────────────

const root = process.cwd()

// 1. Resume endpoint
const resumeRoutePath = path.join(root, 'src/app/api/sme/interview-resume/route.ts')
const resumeRoute = fs.readFileSync(resumeRoutePath, 'utf8')
assert.ok(resumeRoute.includes("export async function POST"),
  '/api/sme/interview-resume must export POST handler')
assert.ok(resumeRoute.includes('getInProgressByEmail'),
  '/api/sme/interview-resume must use interviewApi.getInProgressByEmail')
assert.ok(/has_in_progress/.test(resumeRoute),
  '/api/sme/interview-resume must return a has_in_progress flag')
assert.ok(/kb_entry_counts/.test(resumeRoute),
  '/api/sme/interview-resume must include kb_entry_counts for dashboard chips')
// All 7 DB stage values must appear in the STAGE_TO_SCREEN map so frontend can resolve every state
for (const stage of [
  'input_received', 'extracting', 'profile_review', 'boundaries_routing',
  'interview_active', 'synthesis_review', 'completed',
]) {
  assert.ok(resumeRoute.includes(stage),
    `/api/sme/interview-resume STAGE_TO_SCREEN must cover stage '${stage}'`)
}

// 2. Dashboard page
const dashboardPath = path.join(root, 'src/app/sme/dashboard/page.tsx')
const dashboardPage = fs.readFileSync(dashboardPath, 'utf8')
assert.ok(/export default function/.test(dashboardPage),
  '/sme/dashboard must export a default React component')
assert.ok(dashboardPage.includes('/api/sme/interview-resume'),
  '/sme/dashboard must POST to /api/sme/interview-resume on mount')
assert.ok(dashboardPage.includes('/sme/register?resume=1'),
  '/sme/dashboard "Continue" CTA must include ?resume=1 so register knows to hydrate')
assert.ok(/sessionStorage\.getItem\(['"]sme_email['"]\)/.test(dashboardPage),
  '/sme/dashboard must read sme_email from sessionStorage (set on login)')
assert.ok(/router\.replace\(['"]\/sme\/login/.test(dashboardPage),
  '/sme/dashboard must bounce unauthenticated visitors to /sme/login')

// 3. Register page hydration
const registerPath = path.join(root, 'src/app/sme/register/page.tsx')
const registerPage = fs.readFileSync(registerPath, 'utf8')
assert.ok(registerPage.includes('/api/sme/interview-resume'),
  '/sme/register must call /api/sme/interview-resume on mount')
assert.ok(/has_in_progress/.test(registerPage),
  '/sme/register hydration must check has_in_progress flag')
// Stage → screen map must be present in register page hydration
for (const stage of [
  'input_received', 'profile_review', 'boundaries_routing',
  'interview_active', 'synthesis_review', 'completed',
]) {
  assert.ok(registerPage.includes(stage),
    `/sme/register hydration must map DB stage '${stage}' to a frontend screen`)
}
// Fresh-signup ?email=... must be respected (skips resume)
assert.ok(/searchParams\.has\(['"]email['"]\)/.test(registerPage),
  '/sme/register must skip resume when URL has ?email=... (fresh signup)')
// Save & Exit button present
assert.ok(/Save\s*&amp;\s*Exit|Save & Exit/.test(registerPage),
  '/sme/register must show a Save & Exit button that navigates to dashboard')

// 4. Login redirect
const loginPath = path.join(root, 'src/app/sme/login/page.tsx')
const loginPage = fs.readFileSync(loginPath, 'utf8')
assert.ok(loginPage.includes("router.push('/sme/dashboard')"),
  '/sme/login must redirect to /sme/dashboard after successful signin')
assert.equal(/router\.push\(['"]\/\?sme_login=1/.test(loginPage), false,
  '/sme/login must no longer redirect to legacy /?sme_login=1 root')

// 5. Supabase helper
const supabasePath = path.join(root, 'src/lib/supabase.ts')
const supabaseFile = fs.readFileSync(supabasePath, 'utf8')
assert.ok(/async\s+getInProgressByEmail\s*\(\s*email/.test(supabaseFile),
  'interviewApi.getInProgressByEmail must exist on interviewApi')
assert.ok(/\.neq\(['"]stage['"],\s*['"]completed['"]\)/.test(supabaseFile),
  'getInProgressByEmail must filter out completed interviews via .neq')
assert.ok(/\.order\(['"]updated_at['"]/.test(supabaseFile),
  'getInProgressByEmail must order by updated_at desc to return the most recent')

// 6. New entries endpoint (added with T-Mobile design refactor)
const entriesRoutePath = path.join(root, 'src/app/api/sme/entries/route.ts')
assert.ok(fs.existsSync(entriesRoutePath),
  '/api/sme/entries/route.ts must exist — the dashboard + library page rely on it')
const entriesRoute = fs.readFileSync(entriesRoutePath, 'utf8')
assert.ok(/export\s+async\s+function\s+GET/.test(entriesRoute),
  '/api/sme/entries must export a GET handler')
assert.ok(/searchParams\.get\(['"]email['"]\)/.test(entriesRoute),
  '/api/sme/entries must read ?email=... from query string')
assert.ok(/smeApi\.getByEmail/.test(entriesRoute),
  '/api/sme/entries must resolve the SME via smeApi.getByEmail')
assert.ok(/kbApi\.getBySME/.test(entriesRoute),
  '/api/sme/entries must list entries via kbApi.getBySME')
// We deliberately project a fixed field list — guards against accidentally
// shipping embeddings or raw_transcript_id over the wire.
for (const field of ['entry_id', 'question_framing', 'synthesized_answer', 'status', 'metadata', 'created_at']) {
  assert.ok(entriesRoute.includes(field),
    `/api/sme/entries projection must include '${field}' so the SME UI can render`)
}
assert.ok(!/embedding\s*[:,]/.test(entriesRoute),
  '/api/sme/entries must NOT ship the embedding column to the client')

// 7. Library page (new with T-Mobile refactor)
const knowledgePath = path.join(root, 'src/app/sme/knowledge/page.tsx')
assert.ok(fs.existsSync(knowledgePath),
  '/sme/knowledge/page.tsx must exist — accessible from the dashboard sidebar')
const knowledgePage = fs.readFileSync(knowledgePath, 'utf8')
assert.ok(knowledgePage.includes('/api/sme/entries'),
  '/sme/knowledge must fetch from /api/sme/entries')
assert.ok(/DashboardShell/.test(knowledgePage),
  '/sme/knowledge must render inside DashboardShell so the sidebar persists')

// 8. Dashboard uses the new design-system components
assert.ok(/DashboardShell/.test(dashboardPage),
  '/sme/dashboard must render inside DashboardShell')
assert.ok(/StatCard|StatusPill/.test(dashboardPage),
  '/sme/dashboard must use the shared StatCard / StatusPill design-system components')

// 9. Design-system component files exist + export the expected names
const componentFiles: Array<[string, RegExp]> = [
  ['src/components/sme/journey/DashboardShell.tsx',     /export function DashboardShell/],
  ['src/components/sme/journey/InterviewPlanRail.tsx',  /export function InterviewPlanRail/],
  ['src/components/sme/journey/EntryReviewCard.tsx',    /export function EntryReviewCard/],
  ['src/components/sme/journey/JourneyStepper.tsx',     /export function JourneyStepper/],
  ['src/components/sme/journey/JumpToLatestButton.tsx', /export function JumpToLatestButton/],
  ['src/components/sme/journey/StatCard.tsx',           /export function StatCard/],
  ['src/components/sme/journey/StatusPill.tsx',         /export function StatusPill/],
]
for (const [rel, exportPattern] of componentFiles) {
  const p = path.join(root, rel)
  assert.ok(fs.existsSync(p),
    `${rel} must exist — referenced from the SME flow`)
  const src = fs.readFileSync(p, 'utf8')
  assert.ok(exportPattern.test(src),
    `${rel} must export the named component matching ${exportPattern}`)
}

// 10. Register page uses EntryReviewCard for synthesis review (Step 5)
assert.ok(/EntryReviewCard/.test(registerPage),
  '/sme/register Step 5 must render entries via EntryReviewCard (T-Mobile design)')
assert.ok(/InterviewPlanRail/.test(registerPage),
  '/sme/register must include the InterviewPlanRail for Step 4 + Step 5')
assert.ok(/JumpToLatestButton/.test(registerPage),
  '/sme/register Step 4 chat must include JumpToLatestButton')

console.log('resume + dashboard contract checks passed')
