'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { Sparkles } from 'lucide-react'
import type { ChatMessage, QueryResult, SMEProfile } from '@/types'
import { v4 as uuidv4 } from 'uuid'

const GREETING = "Hello! I'm Thoth, your knowledge assistant. Ask me anything and I'll either answer from our knowledge base or connect you with the right expert."

function greetingMessage(): ChatMessage {
  return { id: uuidv4(), role: 'assistant', content: GREETING, timestamp: new Date().toISOString() }
}

export default function UserChat({
  sessionId,
  initialMessage,
  initialMessages,
  onMessagesChange,
}: {
  sessionId: string
  initialMessage?: string
  /** Hydrate from a saved conversation. When provided, the greeting/auto-send are skipped. */
  initialMessages?: ChatMessage[]
  /** Called whenever the message list changes, so a parent can persist history. */
  onMessagesChange?: (messages: ChatMessage[]) => void
}) {
  const [messages, setMessages] = useState<ChatMessage[]>(
    () => (initialMessages && initialMessages.length ? initialMessages : [greetingMessage()])
  )
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const didAutoSend = useRef(false)

  // Report changes upward for persistence without re-firing on callback identity changes.
  const onChangeRef = useRef(onMessagesChange)
  useEffect(() => {
    onChangeRef.current = onMessagesChange
  })
  useEffect(() => {
    onChangeRef.current?.(messages)
  }, [messages])

  const sendMessageText = useCallback(async (text: string) => {
    if (!text.trim() || loading) return

    const userMsg: ChatMessage = {
      id: uuidv4(),
      role: 'user',
      content: text,
      timestamp: new Date().toISOString()
    }

    setMessages(prev => [...prev, userMsg])
    setLoading(true)

    try {
      const res = await fetch('/api/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text, session_id: sessionId })
      })

      const data = await res.json()
      const result: QueryResult = data.result

      const assistantMsg: ChatMessage = {
        id: uuidv4(),
        role: 'assistant',
        content: formatResponse(result),
        timestamp: new Date().toISOString(),
        metadata: {
          action: result.action,
          routed_sme: result.routed_sme,
          routed_smes: result.routed_smes,
          routing_reason: result.routing_reason,
          confidence: result.confidence_score,
          sources: result.sources as any
        }
      }

      setMessages(prev => [...prev, assistantMsg])
    } catch {
      setMessages(prev => [...prev, {
        id: uuidv4(),
        role: 'assistant',
        content: 'Sorry, something went wrong. Please try again.',
        timestamp: new Date().toISOString()
      }])
    } finally {
      setLoading(false)
    }
  }, [loading, sessionId])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => {
    const hydrated = initialMessages && initialMessages.length > 0
    if (initialMessage && !hydrated && !didAutoSend.current) {
      didAutoSend.current = true
      sendMessageText(initialMessage)
    }
  }, [initialMessage, initialMessages, sendMessageText])

  const sendMessage = () => {
    if (!input.trim()) return
    sendMessageText(input)
    setInput('')
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 64px)' }}>
      {/* Messages */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '28px 20px', background: 'white' }}>
        <div style={{ maxWidth: 680, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
          {messages.map(msg => (
            <MessageBubble key={msg.id} message={msg} />
          ))}
          {loading && <TypingIndicator />}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* Input bar */}
      <div style={{ borderTop: '1px solid var(--border)', padding: '16px 20px', background: 'rgba(255,255,255,0.9)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)' }}>
        <div style={{ maxWidth: 680, margin: '0 auto', position: 'relative' }}>
          <input
            type="text"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && sendMessage()}
            placeholder="Ask a question from the approved knowledge base..."
            style={{
              width: '100%',
              paddingLeft: 22,
              paddingRight: 64,
              paddingTop: 15,
              paddingBottom: 15,
              border: '1px solid var(--border-strong)',
              borderRadius: 999,
              fontSize: 16,
              color: 'var(--text-1)',
              outline: 'none',
              background: 'white',
              boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
              transition: 'border-color 0.15s, box-shadow 0.15s'
            }}
            onFocus={e => {
              e.currentTarget.style.borderColor = 'var(--tm-magenta)'
              e.currentTarget.style.boxShadow = '0 0 0 3px rgba(226,0,116,0.12)'
            }}
            onBlur={e => {
              e.currentTarget.style.borderColor = 'var(--border-strong)'
              e.currentTarget.style.boxShadow = '0 1px 4px rgba(0,0,0,0.06)'
            }}
          />
          <button
            onClick={sendMessage}
            disabled={loading || !input.trim()}
            style={{
              position: 'absolute',
              right: 6,
              top: '50%',
              transform: 'translateY(-50%)',
              width: 44,
              height: 44,
              borderRadius: '50%',
              background: loading || !input.trim() ? 'var(--border-strong)' : 'var(--tm-magenta)',
              border: 'none',
              cursor: loading || !input.trim() ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'background 0.15s',
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="22" y1="2" x2="11" y2="13"/>
              <polygon points="22 2 15 22 11 13 2 9 22 2"/>
            </svg>
          </button>
        </div>
      </div>
    </div>
  )
}

// ============================================
// Message Bubble
// ============================================
function MessageBubble({ message }: { message: ChatMessage }) {
  const isUser = message.role === 'user'
  const action = message.metadata?.action
  const sme = message.metadata?.routed_sme
  const routedSmes = message.metadata?.routed_smes || (sme ? [sme] : [])
  const routingReason = message.metadata?.routing_reason
  const confidence = message.metadata?.confidence
  const sources = message.metadata?.sources as any[]

  return (
    <div style={{ display: 'flex', justifyContent: isUser ? 'flex-end' : 'flex-start' }}>
      <div style={{ maxWidth: '80%', minWidth: 0 }}>
        {/* Sender label */}
        {!isUser && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
            <div style={{ width: 24, height: 24, background: 'var(--tm-magenta)', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, color: 'white', fontSize: 12 }}>T</div>
            <span style={{ fontSize: 13, color: 'var(--text-3)', fontWeight: 500 }}>Thoth</span>
          </div>
        )}

        {/* Bubble */}
        <div style={{
          padding: '13px 18px',
          fontSize: 16,
          lineHeight: 1.65,
          ...(isUser
            ? {
                background: 'var(--tm-magenta)',
                color: 'white',
                borderRadius: '20px 20px 4px 20px',
              }
            : {
                background: '#F7F7F7',
                border: '1px solid #EBEBEB',
                color: '#191919',
                borderRadius: '20px 20px 20px 4px',
              }
          )
        }}>
          {message.content}
        </div>

        {/* SOURCES + "Why this answer" block intentionally hidden in demo —
            grounding still drives the answer text above, but the deck wants
            the assistant to feel like a friendly expert, not a citation engine. */}

        {/* === sme_redirect: expert card with Sparkle === */}
        {action === 'routed_sme' && routedSmes.length > 0 && (
          <div style={{ marginTop: 10, background: 'white', border: '1px solid var(--border)', borderRadius: 24, padding: '20px 22px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
              <Sparkles size={14} color="var(--tm-magenta)" fill="var(--tm-magenta)" />
              <p style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--tm-magenta)' }}>Route details</p>
            </div>
            <p style={{ fontSize: 14, color: '#191919', lineHeight: 1.55, marginBottom: 12 }}>
              Thoth did not find enough approved KB coverage to answer directly, so it is pointing you to the expert ownership path.
            </p>
            {routingReason && <p style={{ fontSize: 13, color: 'var(--text-3)', lineHeight: 1.5, marginBottom: 12 }}>{routingReason}</p>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {routedSmes.map((expert, index) => (
                <div key={expert.sme_id || expert.email || index} style={{ border: '1px solid var(--border)', borderRadius: 16, padding: '12px 14px', background: '#F7F7F7' }}>
                  <p style={{ fontSize: 16, fontWeight: 700, color: '#191919', marginBottom: 2 }}>{expert.full_name}</p>
                  {expert.title && <p style={{ fontSize: 13, color: 'var(--text-3)', marginBottom: 8 }}>{expert.title}</p>}
                  {expert.email && (
                    <a href={`mailto:${expert.email}`} style={{ color: 'var(--tm-magenta)', fontSize: 13, fontWeight: 700, textDecoration: 'none' }}>
                      {expert.email}
                    </a>
                  )}
                </div>
              ))}
            </div>
            <div style={{ marginTop: 12, background: '#FFF7FB', border: '1px solid #F5CFE3', borderRadius: 16, padding: '12px 14px' }}>
              <p style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--tm-magenta)', marginBottom: 5 }}>Include this context</p>
              <p style={{ fontSize: 13, color: '#191919', lineHeight: 1.5 }}>Share your original question, the decision or document involved, and any deadline or risk that makes this urgent.</p>
            </div>
          </div>
        )}

        {/* === admin_fallback: quiet ink-50 card === */}
        {action === 'routed_admin' && (
          <div style={{ marginTop: 10, background: '#F6F6F6', border: '1px solid var(--border)', borderRadius: 24, padding: '16px 20px' }}>
            <p style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#9A3412', marginBottom: 8 }}>Route details</p>
            <p style={{ fontSize: 14, color: '#191919', lineHeight: 1.6 }}>
              This question is outside the current SME coverage. Thoth logged it so an admin can assign the right owner or turn it into a new knowledge capture task.
            </p>
            {routingReason && <p style={{ fontSize: 13, color: 'var(--text-3)', lineHeight: 1.5, marginTop: 8 }}>{routingReason}</p>}
            <div style={{ marginTop: 12, background: 'white', border: '1px solid var(--border)', borderRadius: 14, padding: '10px 12px' }}>
              <p style={{ fontSize: 12, fontWeight: 700, color: '#191919', marginBottom: 4 }}>Include this context</p>
              <p style={{ fontSize: 13, color: 'var(--text-3)', lineHeight: 1.5 }}>Add the team, process, document, or policy area you expected Thoth to know about.</p>
            </div>
            <p style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 8, fontFamily: "'SF Mono', Monaco, monospace" }}>Logged for review</p>
          </div>
        )}
      </div>
    </div>
  )
}

const reasonChipStyle = {
  fontSize: 12,
  color: 'var(--text-2)',
  background: 'white',
  border: '1px solid var(--border)',
  borderRadius: 999,
  padding: '4px 9px',
  fontWeight: 600,
}

// ============================================
// Action Badge
// ============================================
function ActionBadge({ action }: { action: string }) {
  const config: Record<string, { label: string; bg: string; color: string }> = {
    answered:     { label: 'From KB',         bg: '#F0FDF4', color: '#15803D' },
    clarified:    { label: 'Clarifying',      bg: '#FEFCE8', color: '#92600A' },
    routed_sme:   { label: 'Routing to SME',  bg: '#EEF2FF', color: '#3730A3' },
    routed_admin: { label: 'Escalated',       bg: '#FFF7ED', color: '#9A3412' },
  }
  const c = config[action] || { label: action, bg: '#F3F3F3', color: 'var(--text-2)' }

  return (
    <span style={{ fontSize: 12, padding: '3px 10px', borderRadius: 999, background: c.bg, color: c.color, fontWeight: 600 }}>
      {c.label}
    </span>
  )
}

// ============================================
// Typing indicator
// ============================================
function TypingIndicator() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <div style={{ width: 24, height: 24, background: 'var(--tm-magenta)', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, color: 'white', fontSize: 12 }}>T</div>
      <div style={{ background: '#F7F7F7', border: '1px solid #EBEBEB', borderRadius: '20px 20px 20px 4px', padding: '12px 18px', display: 'flex', gap: 5, alignItems: 'center' }}>
        <Sparkles size={12} color="var(--tm-magenta)" style={{ marginRight: 4 }} />
        <span style={{ fontSize: 13, color: 'var(--text-3)' }}>Thoth is thinking…</span>
      </div>
    </div>
  )
}

// ============================================
// Safely coerce a source entry to a display label.
// A source may be a string, or an object like { topic_tag, exposable_to_users }
// where topic_tag can be a string, string[], or missing — never render the
// raw object (React throws on object children).
// ============================================
function sourceLabel(s: any): string {
  if (typeof s === 'string') return s
  if (!s || typeof s !== 'object') return ''
  const raw = s.topic_tag ?? s.topic
  if (Array.isArray(raw)) return raw.filter(Boolean).join(', ')
  if (typeof raw === 'string') return raw
  if (typeof s.sme_name === 'string') return s.sme_name
  return ''
}

// ============================================
// Format LLM response to display text
// ============================================
function formatResponse(result: QueryResult): string {
  switch (result.action) {
    case 'answered':
      return result.answer || 'I found some information but could not format a response.'
    case 'clarified':
      return result.clarifying_question || 'Could you provide more details?'
    case 'routed_sme': {
      const experts = result.routed_smes?.length ? result.routed_smes : (result.routed_sme ? [result.routed_sme] : [])
      const expertNames = experts.map(expert => expert.full_name).filter(Boolean)
      const label = expertNames.length > 1 ? expertNames.join(', ') : (expertNames[0] || 'the appropriate expert')
      return `I don't have a complete answer in the knowledge base for this. I'm connecting you with ${label}, who owns this area.`
    }
    case 'routed_admin':
      return "This question falls outside our current knowledge base coverage. I've logged it for the admin team. They'll make sure this knowledge gets captured."
    default:
      return result.answer || 'Please try rephrasing your question.'
  }
}
