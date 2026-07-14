'use client'

import { useState, useRef, useEffect, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Mic, Search, Square, Paperclip, Star } from 'lucide-react'
import { InterviewPlanRail, buildDefaultPlanStages, type PlanStageId } from '@/components/sme/journey/InterviewPlanRail'
import { JumpToLatestButton } from '@/components/sme/journey/JumpToLatestButton'
import { EntryReviewCard } from '@/components/sme/journey/EntryReviewCard'
import { JourneyStepper } from '@/components/sme/journey/JourneyStepper'
import { ChatMarkdown } from '@/components/ChatMarkdown'
import type { InterviewMessage, KBEntry, RoutingPreference } from '@/types'
import type { DomainEntry, TopicEntry } from '@/lib/taxonomy-types'
import type { TaggedTopic } from '@/lib/tagged-topics'
import { deriveTopicsArray, getEntryTopics } from '@/lib/tagged-topics'
import TaggedTopicsEditor from '@/components/sme/TaggedTopicsEditor'

// ============================================
// Stage ribbon — 3 stages matching prototype
// ============================================
const STAGES = [
  { label: 'Profile', screens: ['paste', 'extracting', 'profile_review', 'boundaries'] },
  { label: 'Interview', screens: ['interview'] },
  { label: 'Review', screens: ['synthesizing', 'synthesis_review', 'done'] },
] as const

type Screen =
  | 'paste' | 'extracting' | 'profile_review' | 'boundaries'
  | 'interview' | 'synthesizing' | 'synthesis_review' | 'done'

type Channel = RoutingPreference['channel']

interface DraftProfile {
  full_name: string
  email: string
  title: string
  domain: string
  topics: string[]            // legacy — derived from tagged_topics at submit
  tagged_topics: TaggedTopic[]
  exclusions: string[]
  routing_preferences: RoutingPreference[]
}

interface EntryState {
  entry: KBEntry
  answer: string
  approval: 'pending' | 'approved' | 'rejected'
  // A.5: per-entry metadata. Inherits SME's tagged_topics on creation;
  // SME unchecks irrelevant tags on the review screen before approving.
  metadata: Record<string, string[]>
}

const CHANNEL_LABELS: Record<Channel, string> = {
  teams: 'Teams message',
  email: 'Email',
  scheduling_link: 'Scheduling link',
  in_person: 'In person / by appointment',
}

const DOMAIN_CATEGORY_LABELS: Record<string, string> = {
  telecom: 'Telecom & Network',
  technology: 'Technology & IT',
  business: 'Business & Strategy',
  go_to_market: 'Sales & Marketing',
  legal: 'Legal & Compliance',
  hr: 'Human Resources',
  finance: 'Finance & Accounting',
  operations: 'Operations',
  customer_exp: 'Customer Experience',
  hardware: 'Hardware & Infrastructure',
  creative: 'Brand & Creative',
  career: 'Career & Professional Development',
  other: 'Other',
}

export default function SMERegisterPage() {
  const router = useRouter()
  const [screen, setScreen] = useState<Screen>('paste')
  const [rawInput, setRawInput] = useState('')
  const [extractError, setExtractError] = useState('')
  const [unmatchedTopics, setUnmatchedTopics] = useState<string[]>([])
  const [domains, setDomains] = useState<DomainEntry[]>([])
  const [domainTopics, setDomainTopics] = useState<TopicEntry[]>([])
  const [topicById, setTopicById] = useState<Record<string, TopicEntry>>({})
  const [taxonomyLoading, setTaxonomyLoading] = useState(false)
  const [taxonomyError, setTaxonomyError] = useState('')

  const [draft, setDraft] = useState<DraftProfile>({
    full_name: '', email: '', title: '',
    domain: 'general',
    topics: [], tagged_topics: [], exclusions: [], routing_preferences: []
  })

  const [smeId, setSmeId] = useState<string | null>(null)
  const [interviewId, setInterviewId] = useState<string | null>(null)
  const [messages, setMessages] = useState<InterviewMessage[]>([])
  const [chatInput, setChatInput] = useState('')
  const [chatLoading, setChatLoading] = useState(false)
  const [interviewDone, setInterviewDone] = useState(false)
  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'transcribing' | 'error'>('idle')
  const [voiceError, setVoiceError] = useState('')

  const [entryStates, setEntryStates] = useState<EntryState[]>([])
  const [submitting, setSubmitting] = useState(false)
  // Step-5 review filter — gates which EntryReviewCards are shown.
  // 'all' default so newcomers see every entry; SMEs can drill into Pending
  // when they want to focus on what still needs their attention.
  const [reviewFilter, setReviewFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all')

  const [uploadedDocs, setUploadedDocs] = useState<{ doc_id: string; file_name: string; url: string }[]>([])
  const [uploadingFile, setUploadingFile] = useState(false)
  const [linkInput, setLinkInput] = useState('')
  const [step2UploadState, setStep2UploadState] = useState<'idle' | 'parsing' | 'error'>('idle')
  const [step2UploadError, setStep2UploadError] = useState('')
  const [customTopicInput, setCustomTopicInput] = useState('')
  const [customTopics, setCustomTopics] = useState<string[]>([])
  const [profileErrors, setProfileErrors] = useState<Record<string, string>>({})
  const [routingError, setRoutingError] = useState(false)

  const messagesEndRef = useRef<HTMLDivElement>(null)
  // Refs the scrolling chat container so JumpToLatestButton can watch
  // its scroll position and let SMEs jump back to the most recent message.
  const chatScrollRef = useRef<HTMLDivElement>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const audioChunksRef = useRef<Blob[]>([])
  const audioStreamRef = useRef<MediaStream | null>(null)

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  // Resume from a previous in-progress session.
  //   - Reads sme_email from sessionStorage (set on login).
  //   - URL ?resume=1 (from dashboard's "Continue" CTA) forces resume.
  //   - URL ?email=... (set right after signup) keeps the user on the fresh
  //     Step 1 flow — don't try to resume a brand-new account.
  //   - Hydration covers screen / draft profile / interview_id / messages /
  //     synthesized draft entries. Anything not in the response is left at
  //     its default initial value.
  useEffect(() => {
    const url = new URL(window.location.href)
    const isFreshSignup = url.searchParams.has('email')
    if (isFreshSignup) return
    const storedEmail = typeof window !== 'undefined'
      ? sessionStorage.getItem('sme_email')
      : null
    if (!storedEmail) return

    let active = true
    fetch('/api/sme/interview-resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: storedEmail }),
    })
      .then(res => res.json())
      .then((d: any) => {
        if (!active || !d || d.error) return
        if (d.sme_id) setSmeId(d.sme_id)
        if (!d.has_in_progress) return

        // Map DB stage → frontend screen. completed → 'done' lets SME see
        // the final screen instead of being kicked back to Step 1.
        const stageScreen: Record<string, Screen> = {
          input_received: 'paste',
          extracting: 'paste',
          profile_review: 'profile_review',
          boundaries_routing: 'boundaries',
          interview_active: 'interview',
          synthesis_review: 'synthesis_review',
          completed: 'done',
        }
        const nextScreen = stageScreen[d.stage as string] ?? 'paste'
        setScreen(nextScreen)
        if (d.interview_id) setInterviewId(d.interview_id)

        // Draft profile from DB → component state. Field names mirror
        // DraftProfile; defaults preserve initial-state shape for anything
        // the session was missing.
        if (d.draft_profile && typeof d.draft_profile === 'object') {
          setDraft(prev => ({
            ...prev,
            ...d.draft_profile,
            topics: Array.isArray(d.draft_profile.topics) ? d.draft_profile.topics : prev.topics,
            tagged_topics: Array.isArray(d.draft_profile.tagged_topics) ? d.draft_profile.tagged_topics : prev.tagged_topics,
            exclusions: Array.isArray(d.draft_profile.exclusions) ? d.draft_profile.exclusions : prev.exclusions,
            routing_preferences: Array.isArray(d.draft_profile.routing_preferences) ? d.draft_profile.routing_preferences : prev.routing_preferences,
          }))
        }

        // Message history: DB may store role:'user' (v1 turns) or 'sme'
        // (legacy /sme/interview). UI expects 'sme'/'assistant'.
        if (Array.isArray(d.message_history) && d.message_history.length > 0) {
          const normalized = d.message_history.map((m: any) => ({
            role: (m.role === 'user' ? 'sme' : m.role) as 'sme' | 'assistant',
            content: String(m.content || ''),
            timestamp: m.timestamp || new Date().toISOString(),
          }))
          setMessages(normalized)
        }

        // Synthesized draft entries (only set if we landed on synthesis_review).
        if (Array.isArray(d.draft_entries) && d.draft_entries.length > 0 && nextScreen === 'synthesis_review') {
          setEntryStates(d.draft_entries.map((e: any) => ({
            entry: e as KBEntry,
            answer: e.synthesized_answer || '',
            approval: 'pending' as const,
            metadata: (e.metadata && typeof e.metadata === 'object') ? e.metadata : {},
          })))
        }
      })
      .catch(() => { /* silent — fresh state is a safe fallback */ })
    return () => { active = false }
  }, [])

  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current?.state === 'recording') {
        mediaRecorderRef.current.stop()
      }
      audioStreamRef.current?.getTracks().forEach(track => track.stop())
    }
  }, [])

  useEffect(() => {
    let active = true
    setTaxonomyLoading(true)

    fetch(`/api/taxonomy?domain=${encodeURIComponent(draft.domain)}`)
      .then(res => res.json())
      .then(data => {
        if (!active) return
        if (data.error) throw new Error(data.error)
        const rawDomains: DomainEntry[] = Array.isArray(data.domains) ? data.domains : []
        const nextTopics: TopicEntry[] = Array.isArray(data.topics) ? data.topics : []

        setTaxonomyError('')
        if (rawDomains.length > 0) setDomains(rawDomains)
        setDomainTopics(nextTopics)
        setTopicById(prev => ({
          ...prev,
          ...Object.fromEntries(nextTopics.map(topic => [topic.id, topic])),
        }))
      })
      .catch((error) => {
        if (!active) return
        setDomainTopics([])
        setTaxonomyError(error.message || 'Unable to load taxonomy from Supabase.')
      })
      .finally(() => {
        if (active) setTaxonomyLoading(false)
      })

    return () => { active = false }
  }, [draft.domain])

  // ── Stage + nav helpers ──────────────────────────────────────────────────

  const stageIndex = STAGES.findIndex(s => (s.screens as readonly string[]).includes(screen))

  const SCREEN_ORDER: Screen[] = [
    'paste', 'extracting', 'profile_review', 'boundaries',
    'interview', 'synthesizing', 'synthesis_review', 'done'
  ]
  const screenIdx = SCREEN_ORDER.indexOf(screen)

  // ── Extract profile (screen 1 → 2 → 3) ────────────────────────────────

  const handleExtract = async () => {
    if (!rawInput.trim()) return
    setExtractError('')
    setScreen('extracting')
    try {
      const res = await fetch('/api/sme/onboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'extract', raw_input: rawInput })
      })
      const data = await res.json()
      if (!res.ok) { setExtractError(data.error || 'Extraction failed'); setScreen('paste'); return }
      const p = data.draft_profile
      const taggedTopics: TaggedTopic[] = Array.isArray(p.tagged_topics) ? p.tagged_topics : []
      setDraft({
        full_name: p.full_name || '',
        email: p.email || '',
        title: p.title || '',
        domain: p.domain || 'general',
        tagged_topics: taggedTopics,
        topics: taggedTopics.length > 0 ? deriveTopicsArray(taggedTopics) : (p.topics || []),
        exclusions: p.exclusions || [],
        routing_preferences: p.routing_preferences || []
      })
      setUnmatchedTopics(data.unmatched_topics || [])
      setScreen('profile_review')
    } catch {
      setExtractError('Network error. Try again.')
      setScreen('paste')
    }
  }

  // ── Save profile + start interview (screen 4 → 5) ─────────────────────

  const handleStartInterview = async () => {
    if (!draft.full_name || !draft.email || !draft.domain) return
    setScreen('extracting') // reuse spinner while saving

    try {
      // Save profile to DB
      const profileRes = await fetch('/api/sme/onboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft)
      })
      const profileData = await profileRes.json()
      if (!profileRes.ok) { setExtractError(profileData.error); setScreen('boundaries'); return }
      const sme = profileData.profile
      setSmeId(sme.sme_id)

      // Create interview session
      const topic = draft.topics[0] || draft.domain || 'general_sme'
      const ivRes = await fetch('/api/sme/interview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start', sme_id: sme.sme_id, topic })
      })
      const ivData = await ivRes.json()
      setInterviewId(ivData.interview_id)
      setMessages([{ role: 'assistant', content: ivData.message, timestamp: new Date().toISOString() }])
      setScreen('interview')
    } catch {
      setExtractError('Failed to save profile. Try again.')
      setScreen('boundaries')
    }
  }

  // ── Interview messaging ────────────────────────────────────────────────

  const sendMessage = async () => {
    if (!chatInput.trim() || chatLoading || !interviewId) return
    const messageText = chatInput.trim()
    const userMsg: InterviewMessage = { role: 'sme', content: messageText, timestamp: new Date().toISOString() }
    setMessages(prev => [...prev, userMsg])
    setChatInput('')
    setChatLoading(true)
    try {
      const res = await fetch('/api/sme/interview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'message', interview_id: interviewId, message: messageText })
      })
      const data = await res.json()
      setMessages(prev => [...prev, { role: 'assistant', content: data.message, timestamp: new Date().toISOString() }])
      if (data.status === 'completed') setInterviewDone(true)
    } finally {
      setChatLoading(false)
    }
  }

  const getSupportedAudioMimeType = () => {
    if (typeof MediaRecorder === 'undefined') return ''
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
    return candidates.find(type => MediaRecorder.isTypeSupported(type)) || ''
  }

  const transcribeAudio = async (audioBlob: Blob) => {
    setVoiceState('transcribing')
    setVoiceError('')

    try {
      const formData = new FormData()
      const extension = audioBlob.type.includes('mp4') ? 'mp4' : 'webm'
      const audioFile = new File([audioBlob], `interview-response.${extension}`, {
        type: audioBlob.type || 'audio/webm',
      })
      formData.append('audio', audioFile)

      const res = await fetch('/api/audio/transcribe', {
        method: 'POST',
        body: formData,
      })
      const data = await res.json()

      if (!res.ok) {
        throw new Error(data.error || 'Transcription failed')
      }

      const transcript = String(data.text || '').trim()
      if (!transcript) {
        throw new Error('No speech detected')
      }

      setChatInput(prev => prev.trim() ? `${prev.trim()} ${transcript}` : transcript)
      setVoiceState('idle')
    } catch (error) {
      setVoiceState('error')
      setVoiceError(error instanceof Error ? error.message : 'Transcription failed')
    }
  }

  const startVoiceRecording = async () => {
    if (chatLoading || voiceState === 'transcribing') return

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceState('error')
      setVoiceError('Microphone recording is not supported in this browser.')
      return
    }

    try {
      setVoiceError('')
      audioChunksRef.current = []

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      audioStreamRef.current = stream
      const mimeType = getSupportedAudioMimeType()
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)

      recorder.ondataavailable = event => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data)
      }

      recorder.onstop = () => {
        const audioBlob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        })
        stream.getTracks().forEach(track => track.stop())
        audioStreamRef.current = null
        mediaRecorderRef.current = null
        audioChunksRef.current = []
        void transcribeAudio(audioBlob)
      }

      mediaRecorderRef.current = recorder
      recorder.start()
      setVoiceState('recording')
    } catch (error) {
      setVoiceState('error')
      setVoiceError(error instanceof Error ? error.message : 'Unable to access microphone.')
    }
  }

  const stopVoiceRecording = () => {
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.stop()
    }
  }

  // ── Step 2: append a link or supplemental file to rawInput ──────────────

  const addLink = () => {
    const url = linkInput.trim()
    if (!url) return
    setRawInput(prev => prev ? `${prev}\n${url}` : url)
    setLinkInput('')
  }

  const handleStep2FileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    setStep2UploadState('parsing')
    setStep2UploadError('')
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch('/api/sme/parse-resume', { method: 'POST', body: formData })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Parse failed')
      setRawInput(prev => prev ? `${prev}\n\n${data.text}` : data.text)
      setStep2UploadState('idle')
    } catch (err: any) {
      setStep2UploadError(err.message || 'Could not read file')
      setStep2UploadState('error')
    }
  }

  // ── File upload during interview ───────────────────────────────────────

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files || !interviewId) return
    setUploadingFile(true)
    try {
      for (const file of Array.from(files)) {
        const formData = new FormData()
        formData.append('file', file)
        formData.append('interview_id', interviewId)
        const res = await fetch('/api/sme/upload', { method: 'POST', body: formData })
        const data = await res.json()
        if (res.ok) setUploadedDocs(prev => [...prev, data])
      }
    } finally {
      setUploadingFile(false)
      e.target.value = ''
    }
  }

  // ── Synthesize (screen 5 → 6 → 7) ─────────────────────────────────────

  const handleSynthesize = async () => {
    if (!interviewId || !smeId) return
    setScreen('synthesizing')
    try {
      const res = await fetch('/api/sme/interview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'synthesize',
          interview_id: interviewId,
          sme_id: smeId,
          uploaded_doc_ids: uploadedDocs.map(d => d.doc_id)
        })
      })
      const data = await res.json()
      const entries: KBEntry[] = data.kb_entries || []
      setEntryStates(entries.map(e => ({
        entry: e,
        answer: e.synthesized_answer,
        approval: 'pending',
        // Default metadata inherits whatever synthesize-action seeded onto the
        // row (= the SME's tagged_topics grouped by dimension). SME can uncheck
        // irrelevant tags below before approving.
        metadata: (e as any).metadata || {},
      })))
      setScreen('synthesis_review')
    } catch {
      setScreen('interview')
    }
  }

  // ── Submit approved entries ────────────────────────────────────────────

  const handleSubmit = async () => {
    setSubmitting(true)
    const toApprove = entryStates.filter(s => s.approval === 'approved')
    await Promise.all(toApprove.map(s =>
      fetch('/api/kb/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'sme_approve',
          kb_entry_id: s.entry.entry_id,
          sme_id: smeId,
          edits: {
            synthesized_answer: s.answer,
            // A.5: persist the user-refined metadata (after they unchecked
            // irrelevant inherited tags). Backend will UPDATE knowledge_entries.metadata.
            metadata: s.metadata,
          }
        })
      })
    ))
    setSubmitting(false)
    setScreen('done')
  }

  // ── Topic / channel helpers ────────────────────────────────────────────

  const toggleTopic = (id: string) =>
    setDraft(d => ({
      ...d,
      topics: d.topics.includes(id) ? d.topics.filter(t => t !== id) : [...d.topics, id]
    }))

  const addCustomTopic = () => {
    const trimmed = customTopicInput.trim()
    if (!trimmed || customTopics.includes(trimmed)) return
    setCustomTopics(prev => [...prev, trimmed])
    setCustomTopicInput('')
  }

  const removeCustomTopic = (label: string) =>
    setCustomTopics(prev => prev.filter(t => t !== label))

  const toggleExclusion = (id: string) =>
    setDraft(d => ({
      ...d,
      exclusions: d.exclusions.includes(id) ? d.exclusions.filter(t => t !== id) : [...d.exclusions, id]
    }))

  const addChannel = (ch: Channel) => {
    if (draft.routing_preferences.some(r => r.channel === ch)) return
    setRoutingError(false)
    setDraft(d => ({
      ...d,
      routing_preferences: [...d.routing_preferences, { channel: ch, priority: d.routing_preferences.length + 1 }]
    }))
  }

  const removeChannel = (ch: Channel) =>
    setDraft(d => ({
      ...d,
      routing_preferences: d.routing_preferences
        .filter(r => r.channel !== ch)
        .map((r, i) => ({ ...r, priority: i + 1 }))
    }))

  const moveChannel = (idx: number, dir: -1 | 1) => {
    const prefs = [...draft.routing_preferences]
    const target = idx + dir
    if (target < 0 || target >= prefs.length) return;
    [prefs[idx], prefs[target]] = [prefs[target], prefs[idx]]
    setDraft(d => ({ ...d, routing_preferences: prefs.map((r, i) => ({ ...r, priority: i + 1 })) }))
  }

  const approvedCount = entryStates.filter(s => s.approval === 'approved').length
  const selectedDomainLabel = domains.find(domain => domain.value === draft.domain)?.label || draft.domain

  // ═══════════════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════════════

  return (
    <div className="font-tmo min-h-screen bg-tmo-gray-050 text-tmo-ink leading-relaxed">

      {/* Sticky top chrome — brand mark, auto-save status, Save & Exit */}
      <header className="sticky top-0 z-40 h-16 bg-white/85 backdrop-blur-md border-b border-tmo-gray-200 flex items-center justify-between px-6">
        <button
          onClick={() => router.push('/sme/dashboard')}
          className="flex items-center gap-2.5 hover:opacity-70 transition-opacity"
        >
          <span className="w-8 h-8 rounded-full bg-tmo-magenta text-white text-sm font-extrabold flex items-center justify-center shadow-tmo-cta">
            T
          </span>
          <span className="text-base font-extrabold text-tmo-ink tracking-tight">Project Thoth</span>
        </button>
        <div className="flex items-center gap-4">
          <div className="text-xs text-tmo-gray-600 flex items-center gap-1.5">
            <span
              className={`w-1.5 h-1.5 rounded-full ${screen === 'done' ? 'bg-tmo-success' : 'bg-tmo-success motion-safe:animate-pulse'}`}
            />
            {screen === 'done' ? 'All done!' : 'Auto-saving'}
          </div>
          {/* Save & Exit: every turn is persisted; this is the UX affordance
              signalling SMEs can leave safely and resume from /sme/dashboard. */}
          {screen !== 'done' && (
            <button
              onClick={() => router.push('/sme/dashboard')}
              title="Your progress is auto-saved. You can return any time."
              className="text-xs font-semibold text-tmo-gray-800 hover:text-tmo-ink bg-white border border-tmo-gray-300 hover:border-tmo-ink rounded-full px-3 py-1.5 transition-colors"
            >
              Save &amp; Exit
            </button>
          )}
        </div>
      </header>

      {/* Stage ribbon — pulls the user's eye to where they are in the flow */}
      <div className="max-w-[760px] mx-auto px-5 pt-8 pb-2">
        <StageRibbon stageIndex={stageIndex} />
      </div>

      {/* ── Screen content ── extra top padding pushes the content toward
          the vertical optical center instead of crowding the ribbon. */}
      <div className="max-w-[760px] mx-auto px-5 pt-6 pb-16">

        {/* Screen 1: Paste — prototype #s1 structure is
              .screenhead (naked H1 + lede)
              .card        (input field + icon row, the only white frame)
              .btnrow      (naked buttons on page bg)
            NOT one big card wrapping everything. */}
        {screen === 'paste' && (
          <>
            <Screenhead
              title="Let's skip the 20-field form."
              lede="Paste anything that describes your work and I'll pull out the basics. You just confirm."
            />
            <Card>
              <label htmlFor="paste-field" className="block text-sm font-semibold text-tmo-ink mb-2">
                Paste or describe your role
              </label>
              <textarea
                id="paste-field"
                rows={5}
                value={rawInput}
                onChange={e => setRawInput(e.target.value)}
                placeholder="A short bio, a profile link, or a few sentences about what you do…"
                className="w-full rounded-tmo-input border border-tmo-gray-300 p-3 text-[15px] text-tmo-ink placeholder:text-tmo-gray-400 focus:border-tmo-magenta focus:outline-none focus:ring-1 focus:ring-tmo-magenta resize-y"
              />
              {/* Inline icon row — link / paperclip / hint text. Tooltips
                  match design ("Add a link" / "Attach a PDF or TXT"). */}
              <div className="flex items-center gap-2 mt-3">
                <IconBubble
                  title="Add a link"
                  active={!!linkInput.trim()}
                  onClick={() => {
                    const url = window.prompt('Paste a link to add:')
                    if (url) { setLinkInput(url); addLink() }
                  }}
                >
                  <Search size={14} />
                </IconBubble>
                <label className="cursor-pointer" title="Attach a PDF or TXT">
                  <input
                    type="file"
                    accept=".pdf,.txt,.md"
                    className="hidden"
                    onChange={handleStep2FileUpload}
                    disabled={step2UploadState === 'parsing'}
                  />
                  <span className="w-8 h-8 rounded-full border border-tmo-gray-300 bg-white text-tmo-gray-600 hover:border-tmo-magenta hover:text-tmo-magenta flex items-center justify-center transition-colors">
                    <Paperclip size={14} />
                  </span>
                </label>
                <span className="text-xs text-tmo-gray-500">
                  {step2UploadState === 'parsing' ? 'Reading file…' : 'Add a link or attach a file'}
                </span>
              </div>
            </Card>
            {step2UploadState === 'error' && (
              <div style={{ ...errorStyle, marginTop: 10, padding: '8px 12px', fontSize: 13 }}>{step2UploadError}</div>
            )}
            {extractError && <div style={errorStyle}>{extractError}</div>}
            <BtnRow>
              <button onClick={() => router.push('/')} style={btnTertiary}>Cancel</button>
              <button onClick={handleExtract} disabled={!rawInput.trim()} style={rawInput.trim() ? btnPrimary : btnDisabled}>
                Read it for me →
              </button>
            </BtnRow>
          </>
        )}

        {/* Screen 2 / loading screen */}
        {screen === 'extracting' && (
          <Card>
            <div style={{ textAlign: 'center', padding: '40px 20px' }}>
              <div style={spinnerStyle} />
              <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>Reading your profile...</div>
              <div style={{ fontSize: 15, color: 'var(--text-2)' }}>Extracting name, title, domain, and areas of expertise</div>
            </div>
          </Card>
        )}

        {/* Screen 3: Profile review */}
        {screen === 'profile_review' && (
          <>
            <Screenhead
              title="Did I get this right?"
              lede="Fix anything that's off. Nothing's saved as final yet."
            />
            <Card>
            {/* 2-col field grid: Name / Email / Title / Department.
                Department field carries a small "Change" chip that opens
                the DomainPicker dropdown — the picker handles its own
                open/close state internally. */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
              <ProfileField
                label="Name"
                value={draft.full_name}
                onChange={v => setDraft(d => ({ ...d, full_name: v }))}
                error={profileErrors.full_name}
              />
              <ProfileField
                label="Email"
                value={draft.email}
                onChange={v => setDraft(d => ({ ...d, email: v }))}
                error={profileErrors.email}
              />
              <ProfileField
                label="Title / role"
                value={draft.title}
                onChange={v => setDraft(d => ({ ...d, title: v }))}
                error={profileErrors.title}
              />
              <div>
                <div className="text-xs font-semibold text-tmo-gray-700 mb-1.5">Department</div>
                <DomainPicker
                  domains={domains}
                  selectedValue={draft.domain}
                  loading={taxonomyLoading && domains.length === 0}
                  onChange={domain => setDraft(d => ({ ...d, domain, topics: [], exclusions: [] }))}
                />
              </div>
            </div>

            {/* "Areas you cover" — starred chips via TaggedTopicsEditor.
                The hint mirrors the design's "· star your primary" cue. */}
            <div className="mb-2">
              <div className="flex items-baseline justify-between mb-2">
                <div className="text-sm font-semibold text-tmo-ink">Areas you cover</div>
                <span className="text-xs text-tmo-gray-500">
                  <Star size={11} className="inline mr-0.5 -mt-0.5" />
                  star your primary
                </span>
              </div>
              <TaggedTopicsEditor
                tagged={draft.tagged_topics}
                onChange={next => setDraft(d => ({
                  ...d,
                  tagged_topics: next,
                  topics: deriveTopicsArray(next),
                }))}
                department={draft.domain}
              />
              {profileErrors.topics && (
                <div style={{ ...errorStyle, marginTop: 8 }}>{profileErrors.topics}</div>
              )}
            </div>

            {(profileErrors.full_name || profileErrors.email || profileErrors.title || profileErrors.domain) && (
              <div style={{ ...errorStyle, marginTop: 16 }}>
                Please fill in: {[
                  profileErrors.full_name && 'Name',
                  profileErrors.email && 'Email',
                  profileErrors.title && 'Title / Role',
                  profileErrors.domain && 'Department',
                ].filter(Boolean).join(', ')}
              </div>
            )}
            </Card>
            <BtnRow>
              <button onClick={() => setScreen('paste')} style={btnTertiary}>← Back</button>
              <button
                onClick={() => {
                  const errors: Record<string, string> = {}
                  if (!draft.full_name.trim()) errors.full_name = 'Required'
                  if (!draft.email.trim()) errors.email = 'Required'
                  if (!draft.title.trim()) errors.title = 'Required'
                  if (!draft.domain) errors.domain = 'Required'
                  if (draft.tagged_topics.length === 0) errors.topics = 'Please add at least one area you cover.'
                  setProfileErrors(errors)
                  if (Object.keys(errors).length === 0) setScreen('boundaries')
                }}
                style={btnPrimary}
              >
                Looks good →
              </button>
            </BtnRow>
          </>
        )}

        {/* Screen 3: Boundaries + routing — design (#s3) collapses the
            legacy "which topics are NOT yours" matrix into pure routing
            channels. Exclusions are still inferred at interview time. */}
        {screen === 'boundaries' && (
          <>
            <Screenhead
              title="How should Thoth reach you?"
              lede="When a question isn't yours, this is how I'll reach you. List the channels you check, in order."
            />
            <Card>
            <div className="text-sm font-semibold text-tmo-ink mb-1">
              When a question isn't yours, how should Thoth reach you?
            </div>
            <p className="text-xs text-tmo-gray-500 mb-3">
              Add channels in priority order. Thoth tries the top one first.
            </p>

            {/* Channel picker */}
            <div className="flex gap-2 flex-wrap mb-3">
              {(Object.keys(CHANNEL_LABELS) as Channel[]).map(ch => (
                !draft.routing_preferences.some(r => r.channel === ch) && (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => addChannel(ch)}
                    className="inline-flex items-center gap-1 text-sm font-semibold text-tmo-gray-800 border border-dashed border-tmo-gray-300 hover:border-tmo-magenta hover:text-tmo-magenta rounded-full px-3 py-1.5 transition-colors"
                  >
                    + {CHANNEL_LABELS[ch]}
                  </button>
                )
              ))}
            </div>

            {/* Routing rows — priority-numbered badge + up/down/remove */}
            {draft.routing_preferences.length > 0 && (
              <ul className="flex flex-col gap-2 mt-1">
                {draft.routing_preferences.map((pref, idx) => {
                  const isFirst = idx === 0
                  const isLast = idx === draft.routing_preferences.length - 1
                  return (
                    <li
                      key={pref.channel}
                      className={`flex items-center gap-3 px-3.5 py-3 rounded-tmo-input border ${
                        isFirst
                          ? 'bg-tmo-magenta-100 border-tmo-magenta'
                          : 'bg-white border-tmo-gray-200'
                      }`}
                    >
                      <span
                        className={`w-6 h-6 rounded-full text-[12px] font-extrabold flex items-center justify-center shrink-0 ${
                          isFirst ? 'bg-tmo-magenta text-white' : 'bg-tmo-gray-200 text-tmo-gray-700'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span className="flex-1 text-sm text-tmo-ink">{CHANNEL_LABELS[pref.channel]}</span>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => moveChannel(idx, -1)}
                          disabled={isFirst}
                          aria-label="Move up"
                          className="w-7 h-7 rounded-full border border-tmo-gray-300 text-tmo-gray-700 hover:border-tmo-ink disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center"
                        >↑</button>
                        <button
                          onClick={() => moveChannel(idx, 1)}
                          disabled={isLast}
                          aria-label="Move down"
                          className="w-7 h-7 rounded-full border border-tmo-gray-300 text-tmo-gray-700 hover:border-tmo-ink disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center"
                        >↓</button>
                        <button
                          onClick={() => removeChannel(pref.channel)}
                          aria-label="Remove channel"
                          className="w-7 h-7 rounded-full border border-tmo-error/30 text-tmo-error hover:bg-tmo-error-bg flex items-center justify-center"
                        >×</button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
            {draft.routing_preferences.length === 0 && (
              <div
                className={`text-sm px-3.5 py-3 rounded-tmo-input ${
                  routingError
                    ? 'text-tmo-error bg-tmo-error-bg border border-tmo-error/30'
                    : 'text-tmo-gray-500'
                }`}
              >
                {routingError ? 'Please add at least one contact channel before continuing.' : 'No channels added yet.'}
              </div>
            )}

            {extractError && <div style={errorStyle}>{extractError}</div>}
            </Card>
            <BtnRow>
              <button onClick={() => setScreen('profile_review')} style={btnTertiary}>← Back</button>
              <button
                onClick={() => {
                  if (draft.routing_preferences.length === 0) { setRoutingError(true); return }
                  handleStartInterview()
                }}
                style={btnPrimary}
              >
                Save &amp; start the interview →
              </button>
            </BtnRow>
          </>
        )}

        {/* Screen 4: Interview — prototype #s4 structure is
              .screenhead (naked H1 + lede)
              .iv-wrap > [plan rail | chat card]   (only the chat is a card)
              .btnrow (naked) */}
        {screen === 'interview' && (
          <>
          <Screenhead
            title="Let's talk it through."
            lede="A quick guided conversation in your own words. Skip anything that isn't yours, and pick up anytime."
          />
          <div className="flex flex-col md:flex-row gap-4 md:items-start">
            <InterviewPlanRail
              stages={buildDefaultPlanStages(
                // Heuristic: roughly one stage every ~3 Thoth questions. Five
                // stages × ~3 questions each ≈ 15-question interview. Visual
                // affordance only — no business logic hangs off this.
                (() => {
                  const askedCount = messages.filter(m => m.role === 'assistant').length
                  const allIds: PlanStageId[] = ['cover', 'tricky', 'handoffs', 'mistakes', 'final_check']
                  return allIds[Math.min(Math.floor(askedCount / 3), allIds.length - 1)]
                })(),
                [],
              )}
            />
            <Card style={{ padding: 0, overflow: 'hidden', flex: 1 }}>
              <div className="px-4 md:px-7 pt-5 pb-3">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-tmo-gray-100 text-tmo-gray-600 text-xs">
                  <span className="font-semibold text-tmo-ink">{messages.filter(m => m.role === 'assistant').length}</span>
                  questions asked
                </div>
              </div>

              {/* Chat — Thoth bubbles use magenta accent rail; SME bubbles
                  use the soft chat-out look. Jump-to-latest floats over
                  the scroll container. */}
              <div className="relative">
                <div
                  ref={chatScrollRef}
                  className="bg-tmo-gray-050 px-4 md:px-7 py-4 min-h-[200px] max-h-[380px] overflow-y-auto"
                >
                  {messages.map((msg, i) => (
                    <div key={i} className="mb-3.5">
                      {msg.role === 'assistant' ? (
                        <div className="text-tmo-ink py-1 pl-3 max-w-[92%] text-sm border-l-2 border-tmo-magenta">
                          <span className="text-tmo-magenta-dark font-extrabold uppercase tracking-wide text-[11px]">Thoth</span>
                          <div className="mt-1.5"><ChatMarkdown>{msg.content}</ChatMarkdown></div>
                        </div>
                      ) : (
                        <div className="bg-white text-tmo-ink px-4 py-3 max-w-[85%] ml-auto text-sm border border-tmo-gray-200 shadow-tmo-card" style={{ borderRadius: '14px 14px 4px 14px' }}>
                          {msg.content}
                        </div>
                      )}
                    </div>
                  ))}
                  {chatLoading && (
                    <div className="text-tmo-gray-500 text-sm py-1 pl-3 border-l-2 border-tmo-gray-300">
                      Thinking…
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>
                <JumpToLatestButton scrollContainerRef={chatScrollRef} />
              </div>

              <div className="px-4 md:px-7 pt-4 pb-6">
              <div style={{ display: 'flex', alignItems: 'stretch', gap: 10 }}>
                <textarea
                  rows={2}
                  value={chatInput}
                  onChange={e => setChatInput(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), sendMessage())}
                  placeholder={voiceState === 'recording' ? 'Listening…' : 'Answer in your own words…'}
                  style={{ ...textareaStyle, resize: 'none' }}
                  disabled={chatLoading || voiceState === 'transcribing'}
                />
                <button
                  type="button"
                  onClick={voiceState === 'recording' ? stopVoiceRecording : startVoiceRecording}
                  disabled={chatLoading || voiceState === 'transcribing'}
                  title={voiceState === 'recording' ? 'Stop recording' : 'Record response'}
                  aria-label={voiceState === 'recording' ? 'Stop recording' : 'Record response'}
                  style={{
                    width: 48,
                    minWidth: 48,
                    borderRadius: 10,
                    border: voiceState === 'recording' ? '1px solid var(--danger)' : '1px solid var(--border-strong)',
                    background: voiceState === 'recording' ? 'var(--danger-bg)' : 'white',
                    color: voiceState === 'recording' ? 'var(--danger)' : 'var(--wine)',
                    cursor: chatLoading || voiceState === 'transcribing' ? 'not-allowed' : 'pointer',
                    opacity: chatLoading || voiceState === 'transcribing' ? 0.5 : 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {voiceState === 'recording' ? <Square size={18} /> : <Mic size={19} />}
                </button>
              </div>
              {(voiceState === 'recording' || voiceState === 'transcribing' || voiceError) && (
                <div style={{
                  marginTop: 8,
                  fontSize: 13,
                  color: voiceState === 'error' ? 'var(--danger)' : 'var(--text-3)',
                }}>
                  {voiceState === 'recording' && 'Recording... click stop when you finish.'}
                  {voiceState === 'transcribing' && 'Transcribing your response...'}
                  {voiceState === 'error' && voiceError}
                </div>
              )}

              {/* File upload */}
              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 }}>
                  Supporting documents <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>(optional: attach PDFs or text files)</span>
                </div>
                <label style={{
                  display: 'block', border: '1.5px dashed var(--border-strong)', borderRadius: 8,
                  padding: '10px 14px', textAlign: 'center', cursor: uploadingFile ? 'wait' : 'pointer',
                  background: 'var(--beige)', fontSize: 15, color: 'var(--text-2)', transition: 'border-color 0.15s'
                }}>
                  <input
                    type="file"
                    accept=".pdf,.txt"
                    multiple
                    style={{ display: 'none' }}
                    onChange={handleFileUpload}
                    disabled={uploadingFile}
                  />
                  {uploadingFile ? 'Uploading…' : '+ Attach PDF or text file'}
                </label>
                {uploadedDocs.length > 0 && (
                  <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {uploadedDocs.map(doc => (
                      <span key={doc.doc_id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 10px', background: 'var(--wine-light)', color: 'var(--wine)', borderRadius: 12, fontSize: 14, border: '1px solid var(--wine)' }}>
                        📎 {doc.file_name}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <BtnRow>
                {interviewDone ? (
                  <>
                    <button onClick={handleSynthesize} style={btnSuccess}>Go to Synthesis →</button>
                    <button onClick={sendMessage} disabled={chatLoading || voiceState === 'transcribing' || !chatInput.trim()} style={{ ...(!chatLoading && voiceState !== 'transcribing' && chatInput.trim() ? btnPrimary : btnDisabled), marginLeft: 'auto' }}>Send</button>
                  </>
                ) : (
                  <>
                    <button onClick={handleSynthesize} style={{ ...btnTertiary, fontSize: 12 }}>End interview early</button>
                    <button onClick={sendMessage} disabled={chatLoading || voiceState === 'transcribing' || !chatInput.trim()} style={{ ...(!chatLoading && voiceState !== 'transcribing' && chatInput.trim() ? btnPrimary : btnDisabled), marginLeft: 'auto' }}>Send</button>
                  </>
                )}
              </BtnRow>
            </div>
            </Card>
          </div>
          </>
        )}

        {/* Screen 6: Synthesizing */}
        {screen === 'synthesizing' && (
          <Card>
            <div style={{ textAlign: 'center', padding: '40px 20px' }}>
              <div style={spinnerStyle} />
              <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>Synthesizing your knowledge...</div>
              <div style={{ fontSize: 15, color: 'var(--text-2)' }}>Turning our conversation into structured Q&A entries</div>
            </div>
          </Card>
        )}

        {/* Screen 7: Synthesis review — T-Mobile refactor:
            plan rail (all 5 stages shown as "done"), tabbed filter, and
            EntryReviewCards replacing the legacy EntryCard implementation. */}
        {screen === 'synthesis_review' && (() => {
          const pendingCount = entryStates.filter(s => s.approval === 'pending').length
          const approvedCountLocal = entryStates.filter(s => s.approval === 'approved').length
          const rejectedCount = entryStates.filter(s => s.approval === 'rejected').length

          const visibleStates = entryStates.filter(s =>
            reviewFilter === 'all' ? true : s.approval === reviewFilter
          )

          const TABS: Array<{ key: typeof reviewFilter; label: string; count: number }> = [
            { key: 'all',      label: 'All',      count: entryStates.length },
            { key: 'pending',  label: 'Pending',  count: pendingCount },
            { key: 'approved', label: 'Approved', count: approvedCountLocal },
            { key: 'rejected', label: 'Rejected', count: rejectedCount },
          ]

          return (
            <>
            <Screenhead
              title={`I drafted ${entryStates.length} ${entryStates.length === 1 ? 'entry' : 'entries'}. Here's the quick way through.`}
              lede="Skim and approve the ones that look right, then drill into any you want to refine. Editing reverts an entry to pending."
            />
            <div className="flex flex-col md:flex-row gap-4 md:items-start">
              {/* Plan rail — every stage marked done since we're past the
                  interview. Read-only here (no filter behavior). */}
              <InterviewPlanRail
                stages={buildDefaultPlanStages(null, ['cover', 'tricky', 'handoffs', 'mistakes', 'final_check'])}
                header="Covered in interview"
              />
              <div className="flex-1 min-w-0">
                <Card style={{ marginBottom: 12 }}>
                  {/* Tab filter */}
                  <div className="flex items-center gap-2 flex-wrap">
                    {TABS.map(t => {
                      const isActive = reviewFilter === t.key
                      return (
                        <button
                          key={t.key}
                          type="button"
                          onClick={() => setReviewFilter(t.key)}
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full border transition-colors ${
                            isActive
                              ? 'bg-tmo-ink text-white border-tmo-ink'
                              : 'bg-white text-tmo-gray-800 border-tmo-gray-300 hover:border-tmo-ink'
                          }`}
                        >
                          {t.label}
                          <span className={`text-[11px] ${isActive ? 'text-white/70' : 'text-tmo-gray-500'}`}>
                            {t.count}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </Card>

                <div className="flex flex-col gap-3">
                  {visibleStates.length === 0 ? (
                    <div className="rounded-tmo-card border border-dashed border-tmo-gray-300 bg-white p-8 text-center text-sm text-tmo-gray-600">
                      No entries in this filter.
                    </div>
                  ) : (
                    visibleStates.map((es) => {
                      // Resolve real index back to entryStates so the setter
                      // updates the right row when the filter is active.
                      const idx = entryStates.indexOf(es)
                      return (
                        <EntryReviewCard
                          key={es.entry.entry_id || idx}
                          entry={{
                            entry_id: es.entry.entry_id,
                            question_framing: es.entry.question_framing,
                            synthesized_answer: es.answer,
                            metadata: es.metadata,
                            topic_tag: es.entry.topic_tag,
                            exposable_to_users: es.entry.exposable_to_users,
                          }}
                          approval={es.approval}
                          onAnswerChange={(answer) =>
                            setEntryStates(prev => prev.map((s, i) =>
                              i === idx ? { ...s, answer, approval: 'pending' } : s
                            ))
                          }
                          onMetadataChange={(metadata) =>
                            setEntryStates(prev => prev.map((s, i) =>
                              i === idx ? { ...s, metadata } : s
                            ))
                          }
                          onApprove={() =>
                            setEntryStates(prev => prev.map((s, i) =>
                              i === idx ? { ...s, approval: 'approved' } : s
                            ))
                          }
                          onReject={() =>
                            setEntryStates(prev => prev.map((s, i) =>
                              i === idx ? { ...s, approval: 'rejected' } : s
                            ))
                          }
                          onUndo={() =>
                            setEntryStates(prev => prev.map((s, i) =>
                              i === idx ? { ...s, approval: 'pending' } : s
                            ))
                          }
                          showReject={true}
                        />
                      )
                    })
                  )}
                </div>

                {/* Transcript-privacy reassurance */}
                <div className="mt-4 px-3.5 py-2.5 bg-tmo-gray-100 rounded-tmo-input text-xs text-tmo-gray-600 border-l-4 border-tmo-gray-400">
                  Raw interview transcript stored internally for audit. Never shown to end users.
                </div>

                <BtnRow style={{ marginTop: 20 }}>
                  <button onClick={() => setScreen('interview')} style={btnTertiary}>← Back</button>
                  <button
                    onClick={handleSubmit}
                    disabled={submitting || approvedCount === 0}
                    style={approvedCount > 0 && !submitting ? btnSuccess : btnDisabled}
                  >
                    {submitting ? 'Submitting...' : `Submit ${approvedCount} approved entr${approvedCount === 1 ? 'y' : 'ies'} →`}
                  </button>
                </BtnRow>
              </div>
            </div>
            </>
          )
        })()}

        {/* Screen 6: Done — prototype #s6 has NO card around the seal/H1/
            lede/journey block. Only the "A few things to expect" sits in a
            soft gray card (nextbox). BtnRow is centered, naked. */}
        {screen === 'done' && (
          <div className="text-center pt-2">
            {/* Seal + H1 + lede — naked on page bg (prototype .donewrap) */}
            <div className="w-16 h-16 bg-tmo-success-bg rounded-full mx-auto mb-5 flex items-center justify-center">
              <Check size={32} className="text-tmo-success" strokeWidth={3} />
            </div>
            <h1 className="text-[28px] font-extrabold text-tmo-ink tracking-tight mb-2.5">
              That's everything, {draft.full_name.split(' ')[0] || 'there'}.
            </h1>
            <p className="text-tmo-gray-600 text-[15px] mb-8 max-w-[480px] mx-auto leading-relaxed">
              {approvedCount} {approvedCount === 1 ? 'entry is' : 'entries are'} on their way. Here's where they go next.
            </p>

            {/* Lifecycle stepper — naked between seal and nextbox */}
            <div className="max-w-[520px] mx-auto mb-7 px-2">
              <JourneyStepper />
            </div>

            {/* The only card on this screen — "A few things to expect" */}
            <div className="bg-tmo-gray-100 rounded-tmo-card px-5 py-4 max-w-[520px] mx-auto mb-6 text-left text-sm">
              <div className="font-extrabold text-tmo-ink mb-2 text-[11px] uppercase tracking-wider">
                A few things to expect
              </div>
              <ul className="text-tmo-gray-800 space-y-2 list-none">
                <li className="flex gap-2"><span className="text-tmo-magenta">•</span>You'll get an email when an admin publishes your entries.</li>
                <li className="flex gap-2"><span className="text-tmo-magenta">•</span>Out-of-scope questions route automatically, per your settings.</li>
                <li className="flex gap-2"><span className="text-tmo-magenta">•</span>Thoth will check in around 90 days to refresh anything that's changed.</li>
              </ul>
            </div>
            <BtnRow style={{ justifyContent: 'center' }}>
              <button onClick={() => router.push('/sme/dashboard')} style={btnPrimary}>Go to your dashboard</button>
            </BtnRow>
          </div>
        )}
      </div>

      {/* Legacy floating bottom nav removed — the top StageRibbon shows
          the same progress and the per-screen "← Back" / primary CTA pair
          handles navigation. */}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// Sub-components
// ═══════════════════════════════════════════════════════════════════════════

// T-Mobile design refactor: shared chrome components for the register flow.
// All six screens use Card + StageLabel + BtnRow, so updating these
// propagates the new look without touching screen-specific markup.
function StageRibbon({ stageIndex }: { stageIndex: number }) {
  // ~50% larger than the first pass — bigger dots, slightly bigger label,
  // more breathing room between dot and label so the ribbon reads as a
  // progress bar instead of a tiny inline list.
  return (
    <ol className="flex items-center justify-between gap-3 w-full font-tmo" aria-label="Registration progress">
      {STAGES.map((s, i) => {
        const done = i < stageIndex
        const active = i === stageIndex
        const isLast = i === STAGES.length - 1
        return (
          <li key={s.label} className="flex items-center flex-1 gap-3 last:flex-initial">
            <div className="flex items-center gap-2.5">
              <span
                className={`w-9 h-9 rounded-full flex items-center justify-center text-[14px] font-bold shrink-0 ${
                  active
                    ? 'bg-tmo-magenta text-white ring-4 ring-tmo-magenta-100'
                    : done
                      ? 'bg-tmo-success text-white'
                      : 'bg-tmo-gray-200 text-tmo-gray-600'
                }`}
                aria-hidden="true"
              >
                {done ? '✓' : i + 1}
              </span>
              <span
                className={`text-sm font-semibold ${
                  active
                    ? 'text-tmo-magenta'
                    : done
                      ? 'text-tmo-ink'
                      : 'text-tmo-gray-500'
                }`}
              >
                {s.label}
              </span>
            </div>
            {!isLast && (
              <span
                className={`flex-1 h-0.5 ${done ? 'bg-tmo-success' : 'bg-tmo-gray-200'}`}
                aria-hidden="true"
              />
            )}
          </li>
        )
      })}
    </ol>
  )
}

function Card({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div
      className="bg-white rounded-tmo-card shadow-tmo-card border border-tmo-gray-200 p-7 mb-4 font-tmo"
      style={style}
    >
      {children}
    </div>
  )
}

function BtnRow({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  // Matches prototype `.btnrow` — naked flex row on page background, NOT
  // a card footer. Sits outside the white card frame, no top border.
  return (
    <div
      className="flex gap-2.5 mt-4 flex-wrap justify-end items-center"
      style={style}
    >
      {children}
    </div>
  )
}

function StageLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[11px] font-extrabold uppercase tracking-wider text-tmo-magenta-dark mb-2 font-tmo">
      {children}
    </div>
  )
}

// Prototype `.screenhead` — centered H1 + lede on the page background,
// NOT inside the white card. Every register screen above the input
// uses this so the H1 doesn't sit inside a white frame.
//
// max-width on the lede was 52ch (matches prototype CSS) — that wraps the
// full lede to 3 cramped lines at our viewport width. Widened to 640px so
// most ledes sit on a single line; H1 gets extra top margin to push it
// off the stage ribbon (which got bigger above).
function Screenhead({ title, lede }: { title: string; lede: string }) {
  return (
    <div className="text-center mb-6 mt-6">
      <h1 className="text-[28px] font-extrabold text-tmo-ink tracking-tight leading-tight mb-3">
        {title}
      </h1>
      <p className="text-tmo-gray-600 text-[15px] leading-relaxed max-w-[640px] mx-auto">
        {lede}
      </p>
    </div>
  )
}

// One labeled text input used on Screen 2 (profile review). Renders the
// design's compact "label above, error below" pattern. Errors get a small
// inline message that flips the border red so the SME's eye lands on it.
function ProfileField({
  label,
  value,
  onChange,
  error,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  error?: string
}) {
  return (
    <div>
      <div className="text-xs font-semibold text-tmo-gray-700 mb-1.5">{label}</div>
      <input
        type="text"
        value={value}
        onChange={e => onChange(e.target.value)}
        className={`w-full rounded-tmo-input px-3 py-2 text-sm bg-white focus:outline-none focus:ring-1 ${
          error
            ? 'border border-tmo-error focus:border-tmo-error focus:ring-tmo-error'
            : 'border border-tmo-gray-300 focus:border-tmo-magenta focus:ring-tmo-magenta'
        }`}
      />
      {error && <div className="text-[11px] text-tmo-error mt-1">{error}</div>}
    </div>
  )
}

// Small circular icon button used inline in the Screen-1 paste card
// (link + paperclip pair). Picks up the magenta accent on hover or when
// the user has typed something into the linked text input.
function IconBubble({
  title,
  active,
  onClick,
  children,
}: {
  title: string
  active?: boolean
  onClick?: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors ${
        active
          ? 'border-tmo-magenta bg-tmo-magenta-100 text-tmo-magenta'
          : 'border-tmo-gray-300 bg-white text-tmo-gray-600 hover:border-tmo-magenta hover:text-tmo-magenta'
      }`}
    >
      {children}
    </button>
  )
}

function DomainPicker({
  domains,
  selectedValue,
  loading,
  onChange,
}: {
  domains: DomainEntry[]
  selectedValue: string
  loading: boolean
  onChange: (value: string) => void
}) {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const selectedDomain = domains.find(domain => domain.value === selectedValue)
  const normalizedQuery = query.trim().toLowerCase()

  // Phase 1 of taxonomy redesign: show ONLY top-level departments (parent_value=null).
  // The 3-layer structure (department → practice_area → topic) confused users; we
  // now expose a single flat list of 10 departments. Practice areas still live in DB
  // as inactive rows for backend routing precision but are hidden from this UI.
  const departments = useMemo(() => {
    const isDepartment = (d: DomainEntry) => !d.parent_value
    const matchesQuery = (d: DomainEntry) =>
      !normalizedQuery ||
      [d.label, d.value.replace(/_/g, ' ')].some(t => t.toLowerCase().includes(normalizedQuery))
    return domains
      .filter(d => isDepartment(d) && matchesQuery(d))
      .sort((a, b) => {
        // Push "General / Cross-functional" to the end (fallback should be visually last)
        if (a.value === 'general') return 1
        if (b.value === 'general') return -1
        return a.label.localeCompare(b.label)
      })
  }, [domains, normalizedQuery])

  const selectDomain = (value: string) => {
    onChange(value)
    setQuery('')
    setExpanded(false)
  }

  return (
    <div className="rounded-tmo-input border border-tmo-gray-300 bg-white overflow-hidden">
      {/* Closed-state row — height-matched to the sibling ProfileField inputs
          (px-3 py-2 text-sm). Internal "Department" sub-label dropped because
          the screen-level label sits above this picker now. Change button is
          a plain magenta text link, no border. */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 min-h-[38px]">
        <span className="text-sm text-tmo-ink truncate">
          {selectedDomain?.label || selectedValue || 'Choose a department'}
        </span>
        <button
          type="button"
          onClick={() => setExpanded(open => !open)}
          className="text-xs font-semibold text-tmo-magenta hover:text-tmo-magenta-press transition-colors px-1 shrink-0"
        >
          {expanded ? 'Done' : 'Change'}
        </button>
      </div>

      {expanded && (
        <>
          <label style={domainSearchStyle}>
            <Search size={16} aria-hidden="true" />
            <input
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="Search departments..."
              style={domainSearchInputStyle}
              autoFocus
            />
          </label>

          <div style={domainListStyle}>
            {loading && <div style={domainEmptyStyle}>Loading departments...</div>}
            {!loading && (
              <div style={{ display: 'grid', gap: 6 }}>
                {departments.map(domain => {
                  const selected = domain.value === selectedValue
                  return (
                    <button
                      key={domain.value}
                      type="button"
                      onClick={() => selectDomain(domain.value)}
                      style={selected ? domainOptionSelectedStyle : domainOptionStyle}
                      aria-pressed={selected}
                    >
                      <span>{domain.label}</span>
                      {selected && <Check size={16} aria-hidden="true" />}
                    </button>
                  )
                })}
              </div>
            )}
            {!loading && departments.length === 0 && (
              <div style={domainEmptyStyle}>No departments match "{query}". Try a broader term.</div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function EntryCard({ state, topicById, onChange, onMetadataChange, onApprove, onReject }: {
  state: EntryState
  topicById: Record<string, TopicEntry>
  onChange: (v: string) => void
  onMetadataChange: (next: Record<string, string[]>) => void
  onApprove: () => void
  onReject: () => void
}) {
  const { entry, answer, approval, metadata } = state
  const [editing, setEditing] = useState(false)
  // L3: chip list derives from metadata first (single source of truth) +
  // falls back to legacy topic_tag for entries created before L3 Step A.
  const tags = getEntryTopics({ ...entry, metadata }).all

  // A.5: Build a flat list of inheritable tags from the metadata blob, grouped
  // by dimension. Each tag is rendered as a checkbox; SME unchecks any that
  // don't apply to THIS specific entry.
  function isChecked(dim: string, value: string): boolean {
    return Array.isArray(metadata[dim]) && metadata[dim].includes(value)
  }
  function toggle(dim: string, value: string) {
    const current = metadata[dim] || []
    const next = current.includes(value)
      ? current.filter(v => v !== value)
      : [...current, value]
    onMetadataChange({ ...metadata, [dim]: next })
  }
  // Render order (department always last, hidden — it's not user-toggleable):
  const VISIBLE_DIMENSIONS: { key: string; label: string }[] = [
    { key: 'practice_area',   label: 'Practice Area' },
    { key: 'business_action', label: 'Business Action' },
    { key: 'jurisdiction',    label: 'Jurisdiction' },
    { key: 'audience',        label: 'Audience' },
    { key: 'topic',           label: 'Topic' },
  ]
  const hasAnyMetadata = VISIBLE_DIMENSIONS.some(d => (metadata[d.key] || []).length > 0)

  return (
    <div style={{
      border: `1px solid ${approval === 'approved' ? '#C6E0B0' : editing ? 'var(--wine)' : 'var(--border)'}`,
      borderRadius: 20, padding: 20, marginBottom: 12,
      background: approval === 'approved' ? '#F8FCF4' : editing ? 'var(--wine-light)' : 'white'
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10, gap: 12 }}>
        <div style={{ flex: 1 }}>
          <div style={{ marginBottom: 6 }}>
            {tags.map((tag, i) => (
              <span key={tag} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 8px', background: i === 0 ? 'var(--wine)' : 'var(--wine-light)', color: i === 0 ? 'white' : 'var(--wine)', borderRadius: 12, fontSize: 14, margin: '3px 4px 3px 0', fontWeight: i === 0 ? 500 : 400 }}>
                {i === 0 ? '★' : '☆'} {topicById[tag]?.display || tag}
              </span>
            ))}
          </div>
          <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 8 }}>{entry.question_framing}</div>
        </div>
        <div>
          {approval === 'approved' && <span style={{ padding: '3px 10px', borderRadius: 12, fontSize: 15, fontWeight: 500, background: 'var(--success-bg)', color: 'var(--success)' }}>Approved</span>}
          {approval === 'rejected' && <span style={{ padding: '3px 10px', borderRadius: 12, fontSize: 15, fontWeight: 500, background: 'var(--danger-bg)', color: 'var(--danger)' }}>Rejected</span>}
          {approval === 'pending' && !entry.exposable_to_users && <span style={{ padding: '3px 10px', borderRadius: 12, fontSize: 15, fontWeight: 500, background: '#FFF8EE', color: 'var(--warning)' }}>Route only</span>}
          {approval === 'pending' && entry.exposable_to_users && <span style={{ padding: '3px 10px', borderRadius: 12, fontSize: 15, fontWeight: 500, background: 'var(--warning-bg)', color: 'var(--warning)' }}>Pending</span>}
        </div>
      </div>

      {editing ? (
        <div>
          <label style={{ display: 'block', fontSize: 15, fontWeight: 600, color: 'var(--text-2)', textTransform: 'uppercase', letterSpacing: '0.4px', margin: '12px 0 6px' }}>Synthesized answer</label>
          <textarea
            rows={4}
            value={answer}
            onChange={e => onChange(e.target.value)}
            style={{ ...textareaStyle, fontSize: 15 }}
          />
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button onClick={() => setEditing(false)} style={{ ...btnTertiary, padding: '6px 12px', fontSize: 12 }}>Cancel</button>
            <button onClick={() => { setEditing(false); onApprove() }} style={{ ...btnSuccess, padding: '6px 12px', fontSize: 12 }}>Save &amp; Approve</button>
          </div>
        </div>
      ) : (
        <>
          <div style={{ fontSize: 15, color: 'var(--text-1)', lineHeight: 1.6 }}>{answer}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', fontSize: 15, color: 'var(--text-2)', marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
            <span>{entry.exposable_to_users ? '👁 Exposable to end users' : '🔒 Internal only: end users see routing message'}</span>
          </div>

          {/* A.5: Tag inheritance + uncheck — SME refines per-entry metadata */}
          {hasAnyMetadata && (
            <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px dashed var(--border)' }}>
              <div style={{ fontSize: 12, color: 'var(--text-3)', marginBottom: 8, lineHeight: 1.5 }}>
                <b>Tags for this entry</b>: inherited from your profile. Uncheck any that don't apply to this specific entry; this drives more precise user-query routing.
              </div>
              {VISIBLE_DIMENSIONS.map(({ key, label }) => {
                const values: string[] = Array.isArray(metadata[key]) ? metadata[key] : []
                if (values.length === 0) return null
                return (
                  <div key={key} style={{ marginBottom: 6 }}>
                    <span style={{ fontSize: 11, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: 0.5, marginRight: 8 }}>{label}:</span>
                    {values.map(v => {
                      const checked = isChecked(key, v)
                      return (
                        <span
                          key={v}
                          onClick={() => toggle(key, v)}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: 4,
                            padding: '3px 9px', margin: '3px 4px 3px 0',
                            borderRadius: 999, fontSize: 12, cursor: 'pointer', userSelect: 'none',
                            background: checked ? 'var(--tm-magenta)' : '#F3F4F6',
                            color: checked ? 'white' : '#9CA3AF',
                            border: checked ? '1px solid var(--tm-magenta)' : '1px solid #E5E7EB',
                            textDecoration: checked ? 'none' : 'line-through',
                          }}
                          title={checked ? 'Click to remove from this entry' : 'Click to re-add to this entry'}
                        >
                          {checked ? '✓' : '✕'} {v}
                        </span>
                      )
                    })}
                  </div>
                )
              })}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button onClick={() => setEditing(true)} style={{ ...btnTertiary, padding: '6px 12px', fontSize: 12 }}>Edit</button>
            {approval !== 'approved' && (
              <button onClick={onApprove} style={{ ...btnSuccess, padding: '6px 12px', fontSize: 12 }}>✓ Approve</button>
            )}
            {approval !== 'rejected' && (
              <button onClick={onReject} style={{ ...btnDanger, padding: '6px 12px', fontSize: 12 }}>Reject</button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// Shared inline styles (mirrors prototype CSS tokens)
// ═══════════════════════════════════════════════════════════════════════════

// Typography tokens kept as inline-style React.CSSProperties because the
// existing screens consume them via `style={h1Style}`. Values mapped to the
// T-Mobile palette so the new look propagates without surgery on each call.
const h1Style: React.CSSProperties = { fontSize: 28, fontWeight: 800, marginBottom: 8, color: 'var(--tmo-ink)', letterSpacing: -0.6, fontFamily: "'Hanken Grotesk', -apple-system, BlinkMacSystemFont, sans-serif" }
const h2Style: React.CSSProperties = { fontSize: 17, fontWeight: 700, marginBottom: 12, color: 'var(--tmo-ink)', fontFamily: "'Hanken Grotesk', -apple-system, BlinkMacSystemFont, sans-serif" }
const subtitleStyle: React.CSSProperties = { color: 'var(--tmo-gray-600)', fontSize: 15, marginBottom: 20 }
const hintBoxStyle: React.CSSProperties = { background: 'var(--beige)', padding: '14px 18px', borderRadius: 10, marginBottom: 16 }
const textareaStyle: React.CSSProperties = { width: '100%', padding: '13px 15px', border: '1px solid var(--border-strong)', borderRadius: 10, fontFamily: 'inherit', fontSize: 16, background: 'white', resize: 'vertical', color: 'var(--text-1)', boxSizing: 'border-box' }
const inputStyle: React.CSSProperties = { width: '100%', padding: '11px 14px', border: '1px solid var(--border)', borderRadius: 8, fontFamily: 'inherit', fontSize: 16, background: 'white', color: 'var(--text-1)', boxSizing: 'border-box' }
const colLabelStyle: React.CSSProperties = { fontSize: 14, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-3)', marginBottom: 8, fontWeight: 600 }
const fieldLabelStyle: React.CSSProperties = { fontSize: 14, fontWeight: 500, color: 'var(--text-1)', marginBottom: 6 }
const domainPickerStyle: React.CSSProperties = { border: '1px solid var(--border)', borderRadius: 12, background: 'white', overflow: 'hidden' }
const domainSelectedStyle: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', padding: '12px 14px', background: 'var(--beige)', borderBottom: '1px solid var(--border)' }
const domainCategoryPillStyle: React.CSSProperties = { flexShrink: 0, padding: '4px 9px', borderRadius: 999, background: 'white', border: '1px solid var(--border)', color: 'var(--text-2)', fontSize: 12, fontWeight: 600 }
const domainChangeButtonStyle: React.CSSProperties = { padding: '5px 11px', borderRadius: 999, border: '1px solid var(--tm-magenta)', background: 'white', color: 'var(--tm-magenta)', fontFamily: 'inherit', fontSize: 13, fontWeight: 700, cursor: 'pointer' }
const domainSearchStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderBottom: '1px solid var(--border)', color: 'var(--text-3)' }
const domainSearchInputStyle: React.CSSProperties = { width: '100%', border: 'none', outline: 'none', fontFamily: 'inherit', fontSize: 15, color: 'var(--text-1)', background: 'transparent' }
const domainListStyle: React.CSSProperties = { maxHeight: 270, overflowY: 'auto', padding: '12px 12px 4px' }
const domainGroupHeaderStyle: React.CSSProperties = { fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-3)', fontWeight: 700, marginBottom: 6 }
const domainOptionStyle: React.CSSProperties = { width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8, background: 'white', color: 'var(--text-1)', fontFamily: 'inherit', fontSize: 14, textAlign: 'left', cursor: 'pointer' }
const domainOptionSelectedStyle: React.CSSProperties = { ...domainOptionStyle, borderColor: 'var(--tm-magenta)', background: 'var(--wine-light)', color: 'var(--wine)', fontWeight: 600 }
const domainEmptyStyle: React.CSSProperties = { padding: '14px 8px', color: 'var(--text-3)', fontSize: 14 }
const chipAreaStyle: React.CSSProperties = { padding: 10, border: '1px solid var(--border)', borderRadius: 8, background: 'white', minHeight: 48 }
const chipStyle: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 12px', background: 'var(--wine-light)', color: 'var(--wine)', borderRadius: 14, fontSize: 14, margin: '3px 4px', cursor: 'pointer', border: '1px solid transparent' }
const chipPrimaryStyle: React.CSSProperties = { ...chipStyle, background: 'var(--wine)', color: 'white', fontWeight: 500 }
// Button tokens — T-Mobile design refactor. Primary uses --tmo-magenta with
// a magenta-shaded shadow so it pops over the soft gray background;
// tertiary uses the cool-gray scale so non-primary actions recede.
const btnPrimary: React.CSSProperties = { background: 'var(--tmo-magenta)', color: 'white', border: 'none', padding: '10px 22px', borderRadius: 999, fontSize: 14, fontWeight: 700, cursor: 'pointer', boxShadow: '0 1px 4px rgba(226, 0, 116, 0.25)', transition: 'background 0.15s' }
const btnSuccess: React.CSSProperties = { background: 'var(--tmo-success)', color: 'white', border: 'none', padding: '10px 22px', borderRadius: 999, fontSize: 14, fontWeight: 700, cursor: 'pointer', transition: 'background 0.15s' }
const btnTertiary: React.CSSProperties = { background: 'white', color: 'var(--tmo-gray-800)', border: '1px solid var(--tmo-gray-300)', padding: '10px 22px', borderRadius: 999, fontSize: 14, fontWeight: 600, cursor: 'pointer', transition: 'border-color 0.15s' }
const btnDanger: React.CSSProperties = { background: 'white', color: 'var(--tmo-error)', border: '1px solid rgba(220, 38, 38, 0.3)', padding: '10px 22px', borderRadius: 999, fontSize: 14, fontWeight: 600, cursor: 'pointer' }
const btnDisabled: React.CSSProperties = { ...btnPrimary, opacity: 0.4, cursor: 'not-allowed', boxShadow: 'none' }
const errorStyle: React.CSSProperties = { marginTop: 10, padding: '12px 16px', background: 'var(--danger-bg)', borderLeft: '3px solid var(--danger)', borderRadius: 8, fontSize: 15, color: 'var(--danger)' }
const warningBoxStyle: React.CSSProperties = { padding: '12px 16px', background: 'var(--warning-bg)', borderLeft: '3px solid var(--warning)', borderRadius: 8, fontSize: 15, color: 'var(--warning)' }
const spinnerStyle: React.CSSProperties = {
  display: 'block', width: 32, height: 32,
  border: '3px solid var(--border)', borderTopColor: 'var(--tm-magenta)',
  borderRadius: '50%', margin: '0 auto 12px',
  animation: 'spin 0.8s linear infinite'
}
