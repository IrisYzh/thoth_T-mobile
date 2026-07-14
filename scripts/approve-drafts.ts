/**
 * scripts/approve-drafts.ts
 *
 * Approves + publishes all draft KB entries for the given SME IDs.
 * Used to clean up after a partial auto-onboard run where approval
 * was sent with the wrong field name (entry_id vs kb_entry_id).
 *
 * Usage:
 *   tsx scripts/approve-drafts.ts <sme_id> [<sme_id>...]
 */

const API_BASE = process.env.API_BASE || 'http://localhost:3000'

async function postJSON(url: string, body: any) {
  const res = await fetch(`${API_BASE}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({ _parse_error: 'non-json' }))
  return { status: res.status, json }
}

async function getJSON(url: string) {
  const res = await fetch(`${API_BASE}${url}`)
  const json = await res.json().catch(() => ({ _parse_error: 'non-json' }))
  return { status: res.status, json }
}

async function approveSme(smeId: string) {
  console.log(`\n── SME ${smeId} ──`)
  // List entries
  const list = await getJSON(`/api/kb/approve?sme_id=${encodeURIComponent(smeId)}`)
  if (list.status !== 200) {
    console.error(`  ❌ list failed: ${JSON.stringify(list.json).slice(0, 200)}`)
    return
  }
  const entries: any[] = list.json.entries || []
  const drafts = entries.filter(e => e.status === 'draft')
  const pending = entries.filter(e => e.status === 'pending_review')
  console.log(`  Found ${entries.length} total / ${drafts.length} draft / ${pending.length} pending_review`)

  // SME approve drafts
  let approvedCount = 0
  for (const e of drafts) {
    const ar = await postJSON('/api/kb/approve', {
      action: 'sme_approve',
      kb_entry_id: e.entry_id,
      sme_id: smeId,
    })
    if (ar.status === 200) approvedCount += 1
    else console.error(`    ! sme_approve failed for ${e.entry_id}: ${ar.status} ${JSON.stringify(ar.json).slice(0, 200)}`)
  }
  console.log(`  ✓ ${approvedCount}/${drafts.length} SME-approved`)

  // Admin publish: drafts we just approved + entries already pending_review
  const toPublish = [...drafts, ...pending]
  let publishedCount = 0
  for (const e of toPublish) {
    const ap = await postJSON('/api/kb/approve', {
      action: 'admin_approve',
      kb_entry_id: e.entry_id,
    })
    if (ap.status === 200) publishedCount += 1
    else console.error(`    ! admin_approve failed for ${e.entry_id}: ${ap.status} ${JSON.stringify(ap.json).slice(0, 200)}`)
  }
  console.log(`  ✓ ${publishedCount}/${toPublish.length} admin-published`)
}

;(async () => {
  const smeIds = process.argv.slice(2)
  if (smeIds.length === 0) {
    console.error('Usage: tsx scripts/approve-drafts.ts <sme_id> [<sme_id>...]')
    process.exit(1)
  }
  console.log(`API_BASE: ${API_BASE}`)
  console.log(`Targets:  ${smeIds.join(', ')}`)
  for (const id of smeIds) {
    await approveSme(id)
  }
  console.log('\nDone.')
})().catch(err => {
  console.error('FATAL:', err)
  process.exit(2)
})
