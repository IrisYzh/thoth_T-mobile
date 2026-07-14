import assert from 'node:assert/strict'
import fs from 'node:fs'

const claude = fs.readFileSync('src/lib/claude.ts', 'utf8')
const migration = fs.readFileSync('supabase/migrations/schema.sql', 'utf8')
const v1Approve = fs.readFileSync('src/app/api/v1/knowledge/[entry_id]/admin-approve/route.ts', 'utf8')
const supabase = fs.readFileSync('src/lib/supabase.ts', 'utf8')
const demoSeeder = fs.readFileSync('src/scripts/seed-demo-kb.mjs', 'utf8')

assert.match(claude, /EMBEDDING_MODEL.*text-embedding-3-small/)
assert.doesNotMatch(claude, /generateEmbeddingHuggingFace|padEmbedding/)
assert.match(migration, /embedding_model\s+TEXT/i)
assert.match(migration, /query_embedding\s+vector\(1536\)/i)
assert.match(migration, /e\.embedding_model\s*=\s*'text-embedding-3-small'/i)
assert.doesNotMatch(migration, /COALESCE\(e\.embedding_model/i)
assert.doesNotMatch(migration, /e\.topic_tag/i)
assert.match(v1Approve, /embedding_model/)
assert.doesNotMatch(supabase, /input:\s*number\[\]\s*\|/)
assert.match(supabase, /\.update\(\{\s*embedding:\s*input\.embedding,\s*embedding_model:\s*input\.embedding_model\s*\}\)/)
assert.match(demoSeeder, /embedding_model:\s*EMBEDDING_MODEL/)
assert.doesNotMatch(demoSeeder, /HUGGINGFACE|MiniLM|padEmbedding/i)

console.log('embedding contract checks passed')
