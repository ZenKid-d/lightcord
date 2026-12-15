import { useRef, useState, type FormEvent } from 'react'
import { api, ApiError } from '@/api/client'
import { useQueryClient } from '@tanstack/react-query'
import { GlassButton, GlassInput, toastError } from '@/ui'
import { useT } from '@/i18n'

// Композер (S4): текст + вложения.
// - Enter — отправить, Shift+Enter — новая строка (GlassInput однострочный: Enter ловим keydown).
// - Вложения: POST /api/attachments multipart, клиентский лимит 50 МиБ, превью картинок через thumb_url после upload (id → GET ?variant=thumb отдаёт бэкенд).
// - После send — инвалидация ленты (WS message.created придёт всем, включая отправителя).
const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024

export interface ComposerProps {
  channelId?: string | null
  dmThreadId?: string | null
  placeholder?: string
}

export function Composer({ channelId, dmThreadId, placeholder }: ComposerProps) {
  const t = useT()
  const queryClient = useQueryClient()
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const targetPath = dmThreadId ? `/api/dms/${dmThreadId}/messages` : `/api/channels/${channelId}/messages`
  const queryKey = dmThreadId ? ['dm-messages', dmThreadId] : ['messages', channelId]

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const content = text.trim()
    if (!content && files.length === 0) return
    if (!channelId && !dmThreadId) return
    setBusy(true)
    try {
      const attachmentIds: string[] = []
      for (const file of files) {
        if (file.size > MAX_ATTACHMENT_BYTES) {
          toastError(t('composer.fileTooLarge', { name: file.name }))
          continue
        }
        setUploading(file.name)
        const fd = new FormData()
        fd.append('file', file)
        const up = await api.upload<{ id: string }>('/api/attachments', fd)
        attachmentIds.push(up.id)
      }
      setUploading(null)
      await api.post(targetPath, { content, attachment_ids: attachmentIds })
      setText('')
      setFiles([])
      void queryClient.invalidateQueries({ queryKey })
    } catch (err) {
      toastError(t('composer.sendFailed'), err instanceof ApiError ? err.message : undefined)
    } finally {
      setBusy(false)
      setUploading(null)
    }
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void submit(e as unknown as FormEvent)
    }
  }

  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 8 }}>
      {files.length > 0 ? (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 12 }}>
          {files.map((f) => (
            <li key={`${f.name}-${f.size}`} style={{ padding: '4px 8px', borderRadius: 999, background: 'var(--lc-panel-strong)', display: 'inline-flex', gap: 6, alignItems: 'center' }}>
              <span>{f.name} ({new Intl.NumberFormat().format(Math.max(1, Math.round(f.size / 1024)))} {t('messages.kb')})</span>
              <button data-allow-raw type="button" aria-label={t('composer.removeFile', { name: f.name })} onClick={() => setFiles(files.filter((x) => x !== f))} style={{ background: 'transparent', border: 0, color: 'var(--lc-text-dim)', cursor: 'pointer' }}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {uploading ? <p style={{ margin: 0, fontSize: 12, color: 'var(--lc-text-dim)' }}>{t('composer.uploadingFile', { name: uploading ?? '' })}</p> : null}
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <div style={{ flex: 1, minWidth: 0 }} onKeyDown={onKeyDown}>
          <GlassInput
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={placeholder ?? t('composer.placeholder')}
            aria-label={t('messages.messageTextLabel')}
            className="w-full"
          />
        </div>
        <GlassButton size="sm" type="button" aria-label={t('composer.attachFile')} onClick={() => fileRef.current?.click()}>
          📎
        </GlassButton>
        <input data-allow-raw
          ref={fileRef}
          type="file"
          multiple
          hidden
          aria-label={t('composer.filesLabel')}
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? [])
            const ok: File[] = []
            for (const f of picked) {
              if (f.size > MAX_ATTACHMENT_BYTES) {
                toastError(t('composer.fileTooLargeSkip', { name: f.name }))
                continue
              }
              ok.push(f)
            }
            setFiles((prev) => [...prev, ...ok])
            e.target.value = ''
          }}
        />
        <GlassButton material="tinted" className="bg-sky-500 text-white" type="submit" disabled={busy || (!text.trim() && files.length === 0)}>
          {busy ? '…' : t('composer.send')}
        </GlassButton>
      </div>
    </form>
  )
}
