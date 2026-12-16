// Типы API LightCord (заморожены с бэкендом, см. план §6 / §4.2).

export type PresenceStatus = 'online' | 'idle' | 'offline'

export interface Me {
  id: string
  nickname: string
  email: string
  avatar_url: string | null
  presence: PresenceStatus
  is_instance_owner: boolean
}

export interface PublicUser {
  id: string
  nickname: string
  avatar_url: string | null
  presence: PresenceStatus
}

export interface RegistrationApplication {
  id: string
  nickname: string
  email: string
  status: 'pending' | 'approved' | 'rejected' | 'expired'
  created_at: string
  decided_at: string | null
}

export interface LoginPendingBody {
  code: 'account_pending'
  submitted_at: string
}

export type NotificationLevel = 'dm_mentions' | 'all'

export interface NotificationSettings {
  level: NotificationLevel
  push_enabled: boolean
  admin_application_push: boolean
}

// --- Серверы / каналы (S3, типы для shell-скелета; контракт заморожен) ---

export type ChannelKind = 'text' | 'voice'
export type MemberRole = 'admin' | 'member'

export interface ServerSummary {
  id: string
  name: string
  icon_url: string | null
  owner_id: string
  unread_mentions: number
}

export interface ChannelSummary {
  id: string
  server_id: string
  kind: ChannelKind
  name: string
  position: number
  unread: number
  mentions: number
}

export interface MemberSummary {
  user_id: string
  nickname: string
  avatar_url: string | null
  presence: PresenceStatus
  role: MemberRole
}

// --- Сообщения (S4) ---

export interface AttachmentSummary {
  id: string
  file_name: string
  size_bytes: number
  mime_type: string
  inline_kind: string | null
  url: string
  thumb_url: string | null
}

export interface MessageSummary {
  id: string
  channel_id: string | null
  dm_thread_id: string | null
  author_id: string
  author_nickname: string
  content: string
  created_at: string
  edited_at: string | null
  attachments: AttachmentSummary[]
  reactions: Record<string, number>
  mine_reactions: string[]
  mentions: string[]
}

export interface DmThreadSummary {
  id: string
  peer: PublicUser
  unread: number
}

// --- WS кадры (§4.9) ---

/** Топик подписки; серверный формат: {type, id} (backend ws::protocol::Topic). */
export type WsTopic =
  | { type: 'server'; id: string }
  | { type: 'channel'; id: string }
  | { type: 'dm'; id: string }
  | { type: 'voice'; channel_id: string }

export type WsClientFrame =
  | { type: 'sub'; topic: WsTopic }
  | { type: 'unsub'; topic: WsTopic }
  | { type: 'activity' }
  | { type: 'client_visibility'; visible: boolean }
  | { type: 'voice_join'; channelId: string }
  | { type: 'voice_leave'; channel_id?: string }
  | { type: 'voice_state'; muted: boolean; deafened: boolean; channel_id?: string }
  | { type: 'voice_speaking'; speaking: boolean; channel_id?: string }
  | { type: 'voice_signal'; to: string; data: unknown; channel_id?: string }

export type WsServerFrame =
  | { type: 'presence.updated'; user_id: string; presence: PresenceStatus }
  | { type: 'unread.updated'; server_id?: string; channel_id?: string; dm_thread_id?: string; unread: number; mentions: number }
  | { type: 'member.changed'; server_id: string }
  | { type: 'channel.changed'; server_id: string }
  | { type: 'membership.revoked'; serverId?: string; channelId?: string }
  | { type: 'message.created'; message: MessageSummary }
  | { type: 'message.updated'; message: MessageSummary }
  | { type: 'message.deleted'; message_id: string }
  | { type: 'reaction.updated'; message_id: string; emoji: string; count: number }
  | { type: 'mention'; message: MessageSummary }
  | { type: 'dm.created'; thread_id: string }
  | { type: 'voice.roster'; channel_id: string; participants: { user_id: string; muted: boolean; deafened: boolean; speaking: boolean }[]; user_ids?: string[] }
  | { type: 'voice.state'; channel_id: string; user_id: string; muted: boolean; deafened: boolean; speaking: boolean }
  | { type: 'voice.signal'; from: string; data: unknown }
  | { type: 'voice.full'; channel_id: string }
  | { type: 'error'; code: string; message?: string }
  | { type: 'resync' }

// Push payload строго {type, channelId|dmId, messageId} — без текста и ника (см. sw.js).
export interface PushPayload {
  type: string
  channelId?: string
  dmId?: string
  messageId?: string
}
