import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const routePath = path.join(process.cwd(), 'src/app/api/sme/parse-resume/route.ts')
const route = fs.readFileSync(routePath, 'utf8')

assert.ok(
  route.includes("export const runtime = 'nodejs'"),
  'parse-resume route must force Node runtime for PDF parsing'
)
assert.equal(
  route.includes("pdf-parse/lib/pdf-parse"),
  false,
  'parse-resume route must not import the private pdf-parse/lib/pdf-parse path'
)
assert.ok(
  route.includes('PDFParse') && route.includes("from 'pdf-parse'"),
  'parse-resume route must use the public PDFParse API'
)

console.log('PDF parser contract checks passed')
