/**
 * scripts/backfill-topic-gaps.ts
 *
 * Framework fix (option B): every SME-declared topic must have at least one
 * KB entry so retrieval always has something to find. Many SME interviews only
 * cover one focal topic deeply; the rest stay invisible to vector search.
 *
 * For each SME, this script:
 *   1. Loads declared `topics` from sme_profiles
 *   2. Loads all approved KB entries for that SME, flattens their topic_tags
 *   3. For each declared topic with NO matching entry → creates a routing-only
 *      entry (exposable_to_users=false) pointing the user at the SME with the
 *      topic in their domain. Embeds + publishes immediately.
 *
 * Idempotent: re-running won't duplicate existing routing entries (it skips
 * topics that now have any matching tag).
 *
 * Usage:
 *   tsx scripts/backfill-topic-gaps.ts            # all SMEs
 *   tsx scripts/backfill-topic-gaps.ts <sme_id>   # one SME
 */

import { generateEmbedding } from '../src/lib/claude'
import { kbApi, supabaseAdmin } from '../src/lib/supabase'

// Humanize a snake_case topic for human-readable framings
function humanize(tag: string): string {
  return tag
    .replace(/^article_(\d+)_/, 'Article $1 ')
    .replace(/_/g, ' ')
    .replace(/\b(\w)/g, (_m, c) => c.toUpperCase())
    .replace(/\bMez\b/g, 'MEZ')
    .replace(/\bIp\b/g, 'IP')
    .replace(/\bDpa\b/g, 'DPA')
    .replace(/\bPia\b/g, 'PIA')
}

// Does any covered topic_tag plausibly cover this declared topic?
// Matches by exact + substring (e.g. "article_14_routing_guidelines" covers
// declared "article_14_restricted_transfer" since they share "article_14").
function hasMatchingEntry(declared: string, covered: Set<string>): boolean {
  const d = declared.toLowerCase()
  if (covered.has(d)) return true
  // Article-prefix match: "article_14_X" entries cover "article_14_anything"
  const articleMatch = d.match(/^article_(\d+)/)
  if (articleMatch) {
    const prefix = `article_${articleMatch[1]}_`
    for (const c of covered) if (c.toLowerCase().startsWith(prefix)) return true
  }
  // Substring overlap (rough): if any covered tag shares 2+ tokens with declared
  const dTokens = new Set(d.split('_').filter(t => t.length > 2))
  for (const c of covered) {
    const cTokens = new Set(c.toLowerCase().split('_').filter(t => t.length > 2))
    let shared = 0
    for (const t of dTokens) if (cTokens.has(t)) shared++
    if (shared >= 2) return true
  }
  return false
}

async function backfillForSme(smeId: string) {
  const { data: sme } = await supabaseAdmin.from('sme_profiles')
    .select('sme_id, full_name, title, domain, topics')
    .eq('sme_id', smeId).single()
  if (!sme) { console.log(`! SME ${smeId} not found`); return }

  // Look up human-readable domain label
  const { data: domainRow } = await supabaseAdmin.from('sme_domains')
    .select('label').eq('value', sme.domain).maybeSingle()
  const domainLabel = domainRow?.label || sme.domain

  // Collect covered topic_tags from existing approved entries
  const { data: entries } = await supabaseAdmin.from('knowledge_entries')
    .select('topic_tag').eq('sme_id', smeId).eq('status', 'approved')
  const covered = new Set<string>()
  for (const e of (entries || [])) {
    for (const t of (e.topic_tag || [])) covered.add(String(t).toLowerCase())
  }

  const declared = sme.topics || []
  const gaps = declared.filter((t: string) => !hasMatchingEntry(t, covered))

  console.log(`\n${sme.full_name} (${sme.domain})`)
  console.log(`  declared: ${declared.length}  covered: ${covered.size}  GAPS: ${gaps.length}`)

  if (gaps.length === 0) { console.log('  ✓ no gaps'); return }

  for (const topic of gaps) {
    const humanTopic = humanize(topic)
    const entry = await kbApi.create({
      sme_id: sme.sme_id,
      topic_tag: [topic],
      question_framing: `Who handles ${humanTopic}?`,
      synthesized_answer: `Route to ${sme.full_name} (${domainLabel}). ${humanTopic} is within their domain; contact them directly for case-specific guidance.`,
      exposable_to_users: false,
      status: 'draft',
    })
    await kbApi.smeApprove(entry.entry_id, sme.sme_id)

    const text = entry.question_framing + '\n\n' + entry.synthesized_answer
    const emb = await generateEmbedding(text)
    await kbApi.storeEmbedding(entry.entry_id, emb)
    await kbApi.publish(entry.entry_id)
    console.log(`  + ${topic} → published (${emb.length} dims)`)
  }
}

;(async () => {
  const targetSmeId = process.argv[2]
  if (targetSmeId) {
    await backfillForSme(targetSmeId)
  } else {
    const { data: smes } = await supabaseAdmin.from('sme_profiles').select('sme_id').order('created_at')
    for (const s of (smes || [])) await backfillForSme(s.sme_id)
  }
  console.log('\nDone.')
})().catch(err => { console.error('FATAL:', err); process.exit(2) })
