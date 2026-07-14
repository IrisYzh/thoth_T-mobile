'use client'

import { useEffect, useRef, useState } from 'react'
import { Plus, MessageSquare, Trash2, PanelLeftClose, PanelLeftOpen, LogOut } from 'lucide-react'
import { v4 as uuidv4 } from 'uuid'
import type { ChatMessage } from '@/types'
import UserChat from './UserChat'
import { getStoredUser } from './UserAuthModal'

interface Conversation {
  id: string
  title: string
  messages: ChatMessage[]
  createdAt: string
  updatedAt: string
  /** True once an LLM-generated topic label has been applied (don't overwrite). */
  titleLocked?: boolean
  /** First-message to auto-send for a freshly started chat (not persisted). */
  autoSend?: string
}

function hasUserMessage(c: Conversation) {
  return c.messages.some(m => m.role === 'user')
}

/** Ask the backend for a concise (≤4 word) topic label for the first question. */
async function fetchTopic(question: string): Promise<string | null> {
  try {
    const res = await fetch('/api/title', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    })
    if (!res.ok) return null
    const data = await res.json()
    return typeof data.title === 'string' && data.title.trim() ? data.title.trim() : null
  } catch {
    return null
  }
}

function deriveTitle(messages: ChatMessage[], fallback = 'New chat') {
  const firstUser = messages.find(m => m.role === 'user')
  if (!firstUser) return fallback
  const t = firstUser.content.trim().replace(/\s+/g, ' ')
  return t.length > 38 ? t.slice(0, 38) + '…' : t
}

// ── Workspace ──────────────────────────────────────────────────────
export default function UserWorkspace({
  sessionId,
  initialMessage,
  onLogout,
}: {
  sessionId: string
  initialMessage?: string
  onLogout?: () => void
}) {
  const user = getStoredUser()
  const userId = user?.user_id

  const [conversations, setConversations] = useState<Conversation[]>(() => {
    const now = new Date().toISOString()
    return [{
      id: sessionId,
      title: 'New chat',
      messages: [],
      createdAt: now,
      updatedAt: now,
      autoSend: initialMessage,
    }]
  })
  const [activeId, setActiveId] = useState(sessionId)
  const [collapsed, setCollapsed] = useState(false)

  // Conversations that already have an LLM topic label — so we don't regenerate.
  const titleRequested = useRef<Set<string>>(new Set())

  // Mirror of the latest committed conversations, for building save payloads.
  const conversationsRef = useRef<Conversation[]>(conversations)
  useEffect(() => { conversationsRef.current = conversations }, [conversations])

  // Load this user's chat history from Supabase once on mount.
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    fetch(`/api/user/conversations?user_id=${userId}`)
      .then(r => (r.ok ? r.json() : { conversations: [] }))
      .then(data => {
        if (cancelled) return
        const loaded: Conversation[] = data.conversations || []
        loaded.forEach(c => { if (c.titleLocked) titleRequested.current.add(c.id) })
        setConversations(prev => {
          // Keep the in-memory starter chat (sessionId); drop any dupe from history.
          const starter = prev.find(c => c.id === sessionId)
          const rest = loaded.filter(c => c.id !== sessionId)
          return starter ? [starter, ...rest] : loaded
        })
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [userId, sessionId])

  // Upsert a conversation to Supabase (only once it has a real user message).
  const saveConversation = (conv: Conversation) => {
    if (!userId || !hasUserMessage(conv)) return
    const { autoSend: _autoSend, ...payload } = conv
    fetch('/api/user/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userId, conversation: payload }),
    }).catch(() => {})
  }

  const active = conversations.find(c => c.id === activeId)
  const hasHistory = !!active && active.messages.length > 0

  // Recents: conversations with a user message, newest *created* first. Sorting
  // by creation time keeps order stable so opening a chat doesn't bump it up.
  const recents = conversations
    .filter(hasUserMessage)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))

  const handleMessagesChange = (id: string, messages: ChatMessage[]) => {
    const existing = conversationsRef.current.find(c => c.id === id)
    const updated: Conversation = {
      ...(existing ?? { id, title: 'New chat', messages: [], createdAt: new Date().toISOString(), updatedAt: '' }),
      messages,
      // Keep an LLM topic once locked; otherwise a placeholder from the question.
      title: existing?.titleLocked ? existing.title : deriveTitle(messages, existing?.title),
      updatedAt: new Date().toISOString(),
    }
    setConversations(prev => prev.map(c => (c.id === id ? updated : c)))
    saveConversation(updated)

    // Once the first question lands, generate a concise topic label (once).
    const firstUser = messages.find(m => m.role === 'user')
    if (firstUser && !titleRequested.current.has(id)) {
      titleRequested.current.add(id)
      fetchTopic(firstUser.content).then(topic => {
        if (!topic) return
        const base = conversationsRef.current.find(c => c.id === id)
        if (!base) return
        const titled: Conversation = { ...base, title: topic, titleLocked: true }
        setConversations(prev => prev.map(c => (c.id === id ? titled : c)))
        saveConversation(titled)
      })
    }
  }

  const newChat = () => {
    const now = new Date().toISOString()
    const id = uuidv4()
    setConversations(prev => [
      { id, title: 'New chat', messages: [], createdAt: now, updatedAt: now },
      ...prev,
    ])
    setActiveId(id)
  }

  const deleteConversation = (id: string) => {
    if (userId) {
      fetch(`/api/user/conversations?conversation_id=${id}&user_id=${userId}`, { method: 'DELETE' }).catch(() => {})
    }
    setConversations(prev => {
      const next = prev.filter(c => c.id !== id)
      if (id === activeId) {
        const fallback = next.find(hasUserMessage) ?? next[0]
        if (fallback) {
          setActiveId(fallback.id)
        } else {
          // Nothing left — open a fresh chat.
          const now = new Date().toISOString()
          const fresh: Conversation = { id: uuidv4(), title: 'New chat', messages: [], createdAt: now, updatedAt: now }
          setActiveId(fresh.id)
          return [fresh]
        }
      }
      return next
    })
  }

  return (
    <div className="flex" style={{ height: 'calc(100vh - 64px)' }}>
      {/* ── Sidebar ── */}
      {collapsed ? (
        <div className="hidden md:flex flex-col items-center gap-3 border-r border-ink-100 bg-ink-50/40 py-4 px-2">
          <button
            onClick={() => setCollapsed(false)}
            className="size-9 rounded-lg flex items-center justify-center text-ink-500 hover:bg-ink-100 transition-colors"
            aria-label="Expand sidebar"
          >
            <PanelLeftOpen className="size-5" />
          </button>
          <button
            onClick={newChat}
            className="size-9 rounded-lg flex items-center justify-center text-white bg-magenta-500 hover:bg-magenta-600 transition-colors"
            aria-label="New chat"
          >
            <Plus className="size-5" />
          </button>
        </div>
      ) : (
        <aside className="hidden md:flex w-[272px] shrink-0 flex-col border-r border-ink-100 bg-ink-50/40">
          {/* Header */}
          <div className="p-3">
            <div className="flex items-center justify-between mb-3 px-1">
              <span className="text-sm font-semibold text-ink-700">Chats</span>
              <button
                onClick={() => setCollapsed(true)}
                className="size-7 rounded-md flex items-center justify-center text-ink-400 hover:bg-ink-100 hover:text-ink-700 transition-colors"
                aria-label="Collapse sidebar"
              >
                <PanelLeftClose className="size-4" />
              </button>
            </div>
            <button
              onClick={newChat}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl
                         bg-magenta-500 text-white text-sm font-semibold
                         hover:bg-magenta-600 active:scale-[0.99] transition-all duration-150"
            >
              <Plus className="size-4" strokeWidth={2.5} />
              New chat
            </button>
          </div>

          {/* Recents */}
          <div className="flex-1 overflow-y-auto px-3 pb-3">
            <p className="px-2 mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-400">Recents</p>
            {recents.length === 0 ? (
              <p className="px-2 py-3 text-sm text-ink-400 leading-relaxed">
                Your conversations will show up here.
              </p>
            ) : (
              <div className="flex flex-col gap-0.5">
                {recents.map(c => {
                  const isActive = c.id === activeId
                  return (
                    <div
                      key={c.id}
                      className={`group relative flex items-center gap-2 rounded-lg pl-3 pr-2 py-2 cursor-pointer
                                  transition-colors duration-150 ${
                                    isActive ? 'bg-white shadow-sm text-ink-900' : 'text-ink-600 hover:bg-ink-100/70'
                                  }`}
                      onClick={() => setActiveId(c.id)}
                    >
                      <MessageSquare className={`size-4 shrink-0 ${isActive ? 'text-magenta-500' : 'text-ink-400'}`} />
                      <span className="flex-1 truncate text-sm">{c.title}</span>
                      <button
                        onClick={e => { e.stopPropagation(); deleteConversation(c.id) }}
                        className="size-6 rounded-md flex items-center justify-center text-ink-400
                                   opacity-0 group-hover:opacity-100 hover:bg-ink-200/70 hover:text-red-500 transition-all"
                        aria-label="Delete conversation"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* User footer */}
          {user && (
            <div className="border-t border-ink-100 p-3">
              <div className="flex items-center gap-2.5 px-1">
                <div className="size-8 rounded-full bg-magenta-500 flex items-center justify-center text-white text-sm font-bold shrink-0">
                  {user.name.charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink-900 truncate">{user.name}</p>
                  <p className="text-xs text-ink-400 truncate">{user.email}</p>
                </div>
              </div>
              <button
                onClick={onLogout}
                className="mt-2 w-full flex items-center gap-2 px-2.5 py-2 rounded-lg
                           text-sm text-ink-500 hover:bg-ink-100 hover:text-ink-900 transition-colors duration-150"
              >
                <LogOut className="size-4" />
                Log out
              </button>
            </div>
          )}
        </aside>
      )}

      {/* ── Chat ── */}
      <div className="flex-1 min-w-0">
        <UserChat
          key={activeId}
          sessionId={activeId}
          initialMessages={hasHistory ? active!.messages : undefined}
          initialMessage={!hasHistory ? active?.autoSend : undefined}
          onMessagesChange={msgs => handleMessagesChange(activeId, msgs)}
        />
      </div>
    </div>
  )
}
