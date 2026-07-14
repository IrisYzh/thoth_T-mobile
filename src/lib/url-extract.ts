// ============================================
// url-extract — best-effort fetch + readable-text extraction for URLs
// pasted into SME onboarding (resume links, personal sites, LinkedIn, …).
//
// The LLM can't browse, so when raw input contains a URL we fetch it here,
// strip the HTML to text, and append it to the input the LLM extracts from.
//
// Caveat: sites behind an auth wall (LinkedIn especially) usually return a
// login/"join now" page to anonymous server requests, not the real profile.
// We fetch best-effort and flag when the content looks gated.
// ============================================

const URL_RE = /\bhttps?:\/\/[^\s<>"')]+/gi

/** Pull http(s) URLs out of free text, de-duplicated, trailing punctuation trimmed. */
export function extractUrls(text: string): string[] {
  const matches = text.match(URL_RE) || []
  const cleaned = matches.map(u => u.replace(/[.,;:!?)\]]+$/, ''))
  return Array.from(new Set(cleaned))
}

/** Crude but dependency-free HTML → text. Good enough for LLM extraction. */
function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|br|tr|section|article|header|footer)\s*>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export interface FetchedUrl {
  url: string
  ok: boolean
  text: string
  note?: string
}

/** Fetch one URL and return extracted text (capped), with browser-like headers. */
export async function fetchUrlText(
  url: string,
  maxChars = 6000,
  timeoutMs = 12000
): Promise<FetchedUrl> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: controller.signal,
      redirect: 'follow',
    })
    if (!res.ok) return { url, ok: false, text: '', note: `HTTP ${res.status}` }

    const contentType = res.headers.get('content-type') || ''
    const body = await res.text()
    let text = contentType.includes('html') ? htmlToText(body) : body.trim()
    if (text.length > maxChars) text = text.slice(0, maxChars) + '\n…(truncated)'

    // Heuristic auth-wall detection (LinkedIn returns a short login page).
    const lower = text.toLowerCase()
    const gated =
      /\b(sign in|log in|join now|authwall|create your free account|please enable javascript)\b/.test(lower) &&
      text.length < 1200
    return {
      url,
      ok: true,
      text,
      note: gated ? 'page appears to require login — content may be incomplete' : undefined,
    }
  } catch (err: any) {
    return {
      url,
      ok: false,
      text: '',
      note: err?.name === 'AbortError' ? 'timeout' : err?.message || 'fetch failed',
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * If rawInput contains URLs, fetch up to `maxUrls` of them and append the
 * extracted text so the profile-extraction LLM has real content to work with.
 * Returns the original input unchanged when there are no fetchable URLs.
 */
export async function enrichInputWithUrls(rawInput: string, maxUrls = 3): Promise<string> {
  const urls = extractUrls(rawInput).slice(0, maxUrls)
  if (urls.length === 0) return rawInput

  const fetched = await Promise.all(urls.map(u => fetchUrlText(u)))
  const blocks = fetched
    .filter(f => f.ok && f.text)
    .map(f => `\n\n--- Content fetched from ${f.url}${f.note ? ` (${f.note})` : ''} ---\n${f.text}`)

  if (blocks.length === 0) return rawInput
  return rawInput + blocks.join('')
}
