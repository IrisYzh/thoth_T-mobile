// ============================================
// PROJECT THOTH - Core TypeScript Types
// Matches actual Supabase schema exactly
// ============================================

// --------------------------------------------
// SME Profile (matches sme_profiles table)
// --------------------------------------------
export interface SMEProfile {
  sme_id: string
  full_name: string
  email: string
  title?: string
  domain: string
  topics: string[]
  exclusions: string[]
  routing_preferences: RoutingPreference[]
  availability?: string
  profile_source_input?: string
  created_at: string
  last_reviewed_at?: string
  next_review_due?: string
}

export interface RoutingPreference {
  channel: 'teams' | 'email' | 'scheduling_link' | 'in_person'
  priority: number
}

export type CreateSMEProfile = Omit<SMEProfile, 'sme_id' | 'created_at'>

// --------------------------------------------
// Knowledge Entry (matches knowledge_entries table)
// --------------------------------------------
export type KBStatus = 'draft' | 'pending_review' | 'approved' | 'rejected' | 'stale'

export interface KBEntry {
  entry_id: string
  sme_id: string
  topic_tag?: string[]  // DEPRECATED (L3 Step D): column dropped in migration 012. Optional only for legacy in-memory shapes. Use getEntryTopics() helper for display.
  question_framing: string
  synthesized_answer: string
  retrieval_metadata: {
    question_variants: string[]
    keywords: string[]
    entities: string[]
    route_triggers: string[]
  }
  answer_policy: {
    answer_mode: 'answer' | 'route' | 'clarify'
    sensitivity: 'low' | 'medium' | 'high'
    route_reason?: string
  }
  // Path C: structured payload beyond the user-facing summary. summary mirrors
  // synthesized_answer; key_points lists specific facts; boundaries/route_to_sme/
  // context capture routing decisions. Optional because legacy entries pre-Path-C
  // may have null/empty structured_content.
  structured_content?: {
    summary: string | null
    key_points: string[]
    boundaries: string | null
    route_to_sme: string | null
    context: string | null
  }
  supporting_doc_ids: string[]
  exposable_to_users: boolean
  raw_transcript_id?: string
  embedding?: number[]
  status: KBStatus
  approved_by_sme_id?: string
  approved_at?: string
  next_review_due?: string
  created_at: string
  // Joined (not in DB, populated via select)
  sme_profiles?: SMEProfile
}

export type CreateKBEntry = Omit<KBEntry, 'entry_id' | 'created_at' | 'embedding' | 'sme_profiles'>

// --------------------------------------------
// Raw Transcript (matches raw_transcripts table)
// Never exposed to end users — internal only
// --------------------------------------------
export interface RawTranscript {
  transcript_id: string
  sme_id: string
  session_id: string
  messages: InterviewMessage[]
  uploaded_doc_ids: string[]
  synthesized_entry_ids: string[]
  created_at: string
}

// --------------------------------------------
// Interview Session (matches interview_sessions table)
// --------------------------------------------
export type InterviewStage =
  | 'input_received'
  | 'extracting'
  | 'profile_review'
  | 'boundaries_routing'
  | 'interview_active'
  | 'synthesis_review'
  | 'completed'

export interface InterviewSession {
  session_id: string
  sme_id?: string
  stage: InterviewStage
  message_history: InterviewMessage[]
  draft_profile?: Partial<SMEProfile>
  draft_entries: Partial<KBEntry>[]
  created_at: string
  updated_at: string
}

export interface InterviewMessage {
  role: 'assistant' | 'sme'
  content: string
  timestamp: string
}

// --------------------------------------------
// Query / User Flow
// --------------------------------------------
export type QueryAction = 'answered' | 'routed_sme' | 'routed_admin' | 'clarified'

export interface QueryResult {
  action: QueryAction
  answer?: string
  clarifying_question?: string
  routed_sme?: SMEProfile
  routed_smes?: SMEProfile[]
  routing_reason?: string
  kb_entries_used: string[]
  confidence_score: number
  sources?: {
    topic_tag: string
    exposable_to_users: boolean
  }[]
}

// ============================================
// Admin Queue (schema v0.3)
// Receives every "system can't handle" signal
// Sources: user_query (low-confidence) + sme_intake (unmatched topics)
// ============================================
export type AdminQueueStatus = 'pending' | 'in_review' | 'resolved' | 'needs_sme' | 'dismissed'
export type AdminQueueSource = 'user_query' | 'sme_intake'
export type AdminQueuePriority = 'low' | 'normal' | 'high'

export interface AdminQueueEntry {
  queue_id: string
  source: AdminQueueSource
  signal_type: string           // e.g. 'low_confidence_query' | 'unmatched_topic' | 'routed_admin'
  status: AdminQueueStatus
  payload: Record<string, any>  // original query text, unmatched topic strings, etc.
  assigned_sme_id?: string | null
  topic_guess?: string | null
  priority?: AdminQueuePriority
  duplicate_of?: string | null
  last_seen_at?: string | null
  occurrence_count?: number
  resolution?: string
  resolved_by?: string
  created_at: string
  resolved_at?: string
}

// query_logs table is planned for CI-2, not yet built
export interface QueryLog {
  query_id: string
  query_text: string
  resolution_path: 'kb_answer' | 'sme_redirect' | 'admin_fallback' | 'clarification_asked'
  matched_entry_ids: string[]
  routed_to_sme_id?: string
  confidence_score: number
  created_at: string
}

// --------------------------------------------
// Chat / Conversation (UI only, not persisted)
// --------------------------------------------
export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  timestamp: string
  metadata?: {
    action?: QueryAction
    routed_sme?: SMEProfile
    routed_smes?: SMEProfile[]
    routing_reason?: string
    confidence?: number
    sources?: Array<string | { topic_tag?: string; exposable_to_users?: boolean; sme_name?: string; topic?: string }>
  }
}

// --------------------------------------------
// App Roles
// --------------------------------------------
export type AppRole = 'user' | 'sme' | 'admin'

export interface AppSession {
  role: AppRole
  sme_profile?: SMEProfile
  session_id: string
  initialMessage?: string
}
