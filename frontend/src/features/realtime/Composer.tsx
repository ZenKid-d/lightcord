import { useRef, useState, type FormEvent } from 'react'
import { api, ApiError } from '@/api/client'
import { useQueryClient } from '@tanstack/react-query'
import { GlassButton, GlassInput, toastError } from '@/ui'

// Композер (S4 скелет): текст + вложения (POST /api/attachments → attachment_ids в POST сообщения).
const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024

export function Composer({ channelId }: { channelId: string }) {
  const queryClient = useQueryClient()
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const content = text.trim()
    if (!content && files.length === 0) return
    setBusy(true)
    try {
      const attachmentIds: string[] = []
      for (const file of files) {
        if (file.size > MAX_ATTACHMENT_BYTES) {
          toastError(`Файл «${file.name}» больше 50 МиБ`)
          continue
        }
        const fd = new FormData()
        fd.append('file', file)
        const up = await api.upload<{ id: string }>('/api/attachments', fd)
        attachmentIds.push(up.id)
      }
      await api.post(`/api/channels/${channelId}/messages`, { content, attachment_ids: attachmentIds })
      setText('')
      setFiles([])
      void queryClient.invalidateQueries({ queryKey: ['messages', channelId] })
    } catch (err) {
      toastError('Не удалось отправить', err instanceof ApiError ? err.message : undefined)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 8 }}>
      {files.length > 0 ? (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 12 }}>
          {files.map((f) => (
            <li key={f.name} style={{ padding: '4px 8px', borderRadius: 999, background: 'var(--lc-panel-strong)' }}>
              {f.name} ({Math.max(1, Math.round(f.size / 1024))} КБ)
            </li>
          ))}
        </ul>
      ) : null}
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <GlassInput
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Сообщение… (@ник — упомянуть)"
            aria-label="Текст сообщения"
            className="w-full"
          />
        </div>
        <GlassButton size="sm" type="button" aria-label="Прикрепить файл" onClick={() => fileRef.current?.click()}>
          📎
        </GlassButton>
        <input data-allow-raw
          ref={fileRef}
          type="file"
          multiple
          hidden
          aria-label="Файлы для вложения"
          onChange={(e) => {
            setFiles(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
        <GlassButton material="tinted" className="bg-sky-500 text-white" type="submit" disabled={busy}>
          {busy ? '…' : 'Отправить'}
        </GlassButton>
      </div>
    </form>
  )
}
