// ============================================
// API: /api/user/conversations
// Chat history for the user-facing app, backed by user_conversations.
//   GET    ?user_id=            → list (newest created first)
//   POST   { user_id, conversation }  → upsert one conversation
//   DELETE ?conversation_id=&user_id= → delete one
//
// Note: this trusts the client-supplied user_id (no session token yet).
// Fine for the PoC; a real build would derive user_id from an auth cookie.
// ============================================

import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'

export const runtime = 'nodejs'

function toClient(r: any) {
  return {
    id: r.conversation_id,
    title: r.title,
    messages: Array.isArray(r.messages) ? r.messages : [],
    titleLocked: !!r.title_locked,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }
}

export async function GET(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get('user_id')
  if (!userId) return NextResponse.json({ error: 'user_id required' }, { status: 400 })

  const { data, error } = await supabaseAdmin
    .from('user_conversations')
    .select('conversation_id, title, messages, title_locked, created_at, updated_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ conversations: (data || []).map(toClient) })
}

export async function POST(req: NextRequest) {
  try {
    const { user_id, conversation } = await req.json()
    if (!user_id || !conversation?.id) {
      return NextResponse.json({ error: 'user_id and conversation.id required' }, { status: 400 })
    }

    const row = {
      conversation_id: conversation.id,
      user_id,
      title: conversation.title || 'New chat',
      messages: Array.isArray(conversation.messages) ? conversation.messages : [],
      title_locked: !!conversation.titleLocked,
      created_at: conversation.createdAt || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }

    const { data, error } = await supabaseAdmin
      .from('user_conversations')
      .upsert(row, { onConflict: 'conversation_id' })
      .select('conversation_id, title, messages, title_locked, created_at, updated_at')
      .single()
    if (error) throw error

    return NextResponse.json({ conversation: toClient(data) })
  } catch (err: any) {
    console.error('user/conversations POST error:', err)
    return NextResponse.json({ error: err.message || 'Server error' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  const conversationId = req.nextUrl.searchParams.get('conversation_id')
  const userId = req.nextUrl.searchParams.get('user_id')
  if (!conversationId || !userId) {
    return NextResponse.json({ error: 'conversation_id and user_id required' }, { status: 400 })
  }

  const { error } = await supabaseAdmin
    .from('user_conversations')
    .delete()
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ ok: true })
}
