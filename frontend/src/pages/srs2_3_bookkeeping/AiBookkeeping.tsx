// AI 智能记账：自然语言 / 语音 / 图片识别，生成草稿后确认入账。
// 账单页与 AI 助手页共用；原生端用 Capacitor Camera 调相机/相册，避免 capture 属性兼容问题。
import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera'
import { Capacitor } from '@capacitor/core'
import { accountApi, aiApi, categoryApi } from '../../api/endpoints'
import type { AccountOut, CategoryOut, DraftItem } from '../../api/types'
import { isApiError } from '../../api/client'
import { useToast } from '../../components/Toast'
import { Icon } from '../../components/Icon'
import { Card } from '../../components/ui'
import { centsToYuan, isoToLocalInput, localInputToIso, sanitizeYuanInput, yuanToCents } from '../../utils/money'

type Tab = 'text' | 'voice' | 'image'

interface Props {
  /** 入账成功后回调，用于刷新账单列表 */
  onConfirmed?: () => void
}

/** base64 转 File，供现有上传接口复用 */
function base64ToFile(base64: string, format: string): File {
  const byteString = atob(base64)
  const bytes = new Uint8Array(byteString.length)
  for (let i = 0; i < byteString.length; i++) bytes[i] = byteString.charCodeAt(i)
  const ext = format === 'jpg' ? 'jpeg' : format
  return new File([bytes], `receipt.${format}`, { type: `image/${ext}` })
}

export default function AiBookkeeping({ onConfirmed }: Props) {
  const { toast } = useToast()
  const [tab, setTab] = useState<Tab>('text')
  const [categories, setCategories] = useState<CategoryOut[]>([])
  const [accounts, setAccounts] = useState<AccountOut[]>([])

  const [nlText, setNlText] = useState('')
  const [nlBusy, setNlBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [drafts, setDrafts] = useState<DraftItem[]>([])
  const [confirmBusy, setConfirmBusy] = useState(false)

  const [recording, setRecording] = useState(false)
  const [speechBusy, setSpeechBusy] = useState(false)
  const [transcript, setTranscript] = useState('')
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])

  const [imageBusy, setImageBusy] = useState(false)
  const [ocrText, setOcrText] = useState('')
  // Web 端兜底：浏览器/PWA 没有原生相机插件，仍用 input
  const cameraInputRef = useRef<HTMLInputElement>(null)
  const galleryInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    categoryApi.list().then(setCategories).catch(() => setCategories([]))
    accountApi.list().then(setAccounts).catch(() => setAccounts([]))
  }, [])

  const catsFor = useCallback((type: 'income' | 'expense') =>
    categories.filter((c) => c.kind === type), [categories])

  function applyDraftResult(items: DraftItem[], modeNotice: string) {
    const defaultId = accounts.find((a) => a.is_default)?.id ?? accounts[0]?.id ?? null
    setDrafts(items.map((d) => ({ ...d, account_id: d.account_id ?? defaultId })))
    setNotice(modeNotice)
  }

  function clearDrafts() {
    setDrafts([])
    setNotice('')
    setTranscript('')
    setOcrText('')
  }

  async function parseNl() {
    if (!nlText.trim()) return
    setNlBusy(true)
    setNotice('')
    setTranscript('')
    setOcrText('')
    try {
      const r = await aiApi.parseNl(nlText.trim())
      applyDraftResult(r.items, r.notice)
      setNlText('')
      if (r.items.length === 0) toast('未识别出消费信息，请换个说法', 'error')
    } catch (err) {
      toast(isApiError(err) ? err.message : '解析失败', 'error')
    } finally {
      setNlBusy(false)
    }
  }

  async function startRecording() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast(
        location.protocol === 'https:' || location.hostname === 'localhost'
          ? '当前浏览器不支持录音，请使用文字输入或图片识别'
          : '录音需要 HTTPS 环境，请改用文字或图片输入',
        'error',
      )
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const rec = new MediaRecorder(stream)
      recorderRef.current = rec
      chunksRef.current = []
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data) }
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        setRecording(false)
        const mime = rec.mimeType || chunksRef.current[0]?.type || 'audio/webm'
        const blob = new Blob(chunksRef.current, { type: mime })
        if (blob.size === 0) { toast('没有录到声音，请重试', 'error'); return }
        // 后缀跟随实际编码，否则后端转发给识别服务时会按错误格式解析
        const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : mime.includes('wav') ? 'wav' : 'webm'
        const file = new File([blob], `recording.${ext}`, { type: mime })
        setSpeechBusy(true)
        setNotice('')
        setNlText('')
        setOcrText('')
        try {
          const r = await aiApi.parseSpeech(file)
          setTranscript(r.transcript)
          applyDraftResult(r.items, r.notice)
          if (r.items.length === 0) toast('未识别出消费信息，请换个说法', 'error')
        } catch (err) {
          toast(isApiError(err) ? err.message : '语音识别失败', 'error')
        } finally {
          setSpeechBusy(false)
        }
      }
      rec.start()
      setRecording(true)
    } catch (err) {
      const name = (err as { name?: string })?.name
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        toast('麦克风权限被拒绝，请在系统设置中允许「钱途」使用麦克风', 'error')
      } else if (name === 'NotFoundError') {
        toast('未检测到麦克风设备', 'error')
      } else {
        toast('无法访问麦克风，请检查权限后重试', 'error')
      }
    }
  }

  function stopRecording() {
    recorderRef.current?.stop()
    setRecording(false)
  }

  async function handleImageFile(file: File) {
    if (!file.type.startsWith('image/')) { toast('请选择图片文件', 'error'); return }
    setImageBusy(true)
    setNotice('')
    setTranscript('')
    setNlText('')
    try {
      const r = await aiApi.parseImage(file)
      setOcrText(r.ocr_text)
      applyDraftResult(r.items, r.notice)
      if (r.items.length === 0) toast('图片中未识别出消费信息', 'error')
    } catch (err) {
      toast(isApiError(err) ? err.message : '图片识别失败', 'error')
    } finally {
      setImageBusy(false)
    }
  }

  /** 原生端走 Capacitor Camera，直接调系统相机/相册，不受 WebView capture 属性影响 */
  async function pickImageNative(source: 'camera' | 'gallery') {
    setImageBusy(true)
    try {
      const photo = await Camera.getPhoto({
        quality: 85,
        resultType: CameraResultType.Base64,
        source: source === 'camera' ? CameraSource.Camera : CameraSource.Photos,
        correctOrientation: true,
        allowEditing: false,
      })
      if (!photo.base64String) return
      await handleImageFile(base64ToFile(photo.base64String, photo.format ?? 'jpeg'))
    } catch (err) {
      // 用户主动取消不提示
      const msg = err instanceof Error ? err.message : ''
      if (/cancel|user denied|no image/i.test(msg)) return
      toast(isApiError(err) ? err.message : '无法打开图片，请检查相机/相册权限', 'error')
    } finally {
      setImageBusy(false)
    }
  }

  function onImagePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) void handleImageFile(file)
  }

  async function confirmDrafts() {
    if (drafts.length === 0) return
    for (let i = 0; i < drafts.length; i++) {
      const d = drafts[i]
      if (d.amount_cents <= 0) { toast(`第 ${i + 1} 条草稿金额无效`, 'error'); return }
      if (!d.category_id && !d.category_name) { toast(`第 ${i + 1} 条草稿缺少分类`, 'error'); return }
    }
    setConfirmBusy(true)
    try {
      const r = await aiApi.confirm({ source: draftSource, items: drafts })
      toast(`已入账 ${r.created.length} 笔（草稿确认前不会写入任何账单）`, 'success')
      clearDrafts()
      window.dispatchEvent(new CustomEvent('csaifm:data-changed'))
      window.dispatchEvent(new CustomEvent('csaifm:refresh-notifs'))
      onConfirmed?.()
    } catch (err) {
      toast(isApiError(err) ? err.message : '确认失败，未写入任何账单', 'error')
    } finally {
      setConfirmBusy(false)
    }
  }

  const draftSource: 'nlp' | 'voice' | 'ocr' = tab === 'text' ? 'nlp' : tab === 'voice' ? 'voice' : 'ocr'
  const native = Capacitor.isNativePlatform()

  return (
    <Card title="AI 智能记账" icon="sparkles">
      <div className="flex gap8 mb16">
        <button className={`chip ${tab === 'text' ? 'active' : ''}`} onClick={() => setTab('text')}>
          <Icon name="edit" size={14} />自然语言
        </button>
        <button className={`chip ${tab === 'voice' ? 'active' : ''}`} onClick={() => setTab('voice')}>
          <Icon name="mic" size={14} />语音
        </button>
        <button className={`chip ${tab === 'image' ? 'active' : ''}`} onClick={() => setTab('image')}>
          <Icon name="image" size={14} />图片识别
        </button>
      </div>

      {tab === 'text' && (
        <div className="chat-input-row">
          <input className="input" value={nlText} maxLength={500}
                 placeholder="例如：今天奶茶18，打车25；昨天收到生活费2000"
                 onChange={(e) => setNlText(e.target.value)}
                 onKeyDown={(e) => { if (e.key === 'Enter' && !nlBusy) void parseNl() }} />
          <button className="btn btn-primary" disabled={nlBusy || !nlText.trim()}
                  onClick={() => void parseNl()}>
            <Icon name="sparkles" size={15} />
            {nlBusy ? '解析中…' : '解析'}
          </button>
        </div>
      )}

      {tab === 'voice' && (
        <div className="flex gap8 wrap">
          {recording ? (
            <button className="btn btn-danger" onClick={stopRecording}>
              <Icon name="square" size={15} />停止录音
            </button>
          ) : (
            <button className="btn btn-primary" disabled={speechBusy || recording}
                    onClick={() => void startRecording()}>
              <Icon name="mic" size={16} />
              {speechBusy ? '识别中…' : '开始录音'}
            </button>
          )}
          {recording && <span className="recording-dot" aria-label="录音中" />}
          <span className="muted small" style={{ alignSelf: 'center' }}>
            录音后自动转写并生成草稿；需浏览器麦克风权限
          </span>
        </div>
      )}
      {transcript && <div className="notice-info mt16">语音转写：{transcript}</div>}

      {tab === 'image' && (
        <div className="flex gap8 wrap">
          <button className="btn btn-primary" disabled={imageBusy}
                  onClick={() => native ? void pickImageNative('camera') : cameraInputRef.current?.click()}>
            <Icon name="camera" size={16} />
            拍照识别
          </button>
          <button className="btn btn-outline" disabled={imageBusy}
                  onClick={() => native ? void pickImageNative('gallery') : galleryInputRef.current?.click()}>
            <Icon name="image" size={16} />
            从相册选
          </button>
          {!native && (
            <>
              <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" hidden
                     onChange={onImagePicked} />
              <input ref={galleryInputRef} type="file" accept="image/*" hidden
                     onChange={onImagePicked} />
            </>
          )}
          <span className="muted small" style={{ alignSelf: 'center' }}>
            {imageBusy ? '识别中…' : '上传小票/账单截图，识别结果生成可编辑草稿'}
          </span>
        </div>
      )}
      {ocrText && <div className="notice-info mt16">图片识别文本：{ocrText}</div>}

      {notice && <div className="notice-demo mt16">{notice}</div>}

      {drafts.length > 0 && (
        <div className="mt16">
          <h3 className="card-title mb16">
            <span className="card-title-icon"><Icon name="receipt" size={16} /></span>
            待确认草稿（{drafts.length} 条）
          </h3>
          {drafts.map((d, i) => (
            <div key={i} className="draft-item">
              <select className="select" style={{ width: 90 }}
                      value={d.bill_type}
                      onChange={(e) => {
                        const t = e.target.value as 'income' | 'expense'
                        const first = catsFor(t)[0]
                        updateDraft(i, {
                          bill_type: t,
                          category_id: first?.id ?? null,
                          category_name: first?.name ?? '',
                        })
                      }}>
                <option value="expense">支出</option>
                <option value="income">收入</option>
              </select>
              <span className="draft-amount">
                <input className="input" inputMode="decimal"
                       value={centsToYuan(d.amount_cents)}
                       onChange={(e) => {
                         const cents = yuanToCents(sanitizeYuanInput(e.target.value))
                         if (cents !== null) updateDraft(i, { amount_cents: cents })
                       }} />
              </span>
              <select className="select" style={{ width: 120 }}
                      value={d.category_id ?? ''}
                      onChange={(e) => {
                        const cat = categories.find((c) => c.id === Number(e.target.value))
                        updateDraft(i, { category_id: cat?.id ?? null, category_name: cat?.name ?? '' })
                      }}>
                {catsFor(d.bill_type).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <select className="select" style={{ width: 120 }}
                      value={d.account_id ?? ''}
                      onChange={(e) => updateDraft(i, { account_id: e.target.value ? Number(e.target.value) : null })}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <input className="input" type="datetime-local" style={{ width: 190 }}
                     value={d.occurred_at ? isoToLocalInput(d.occurred_at) : ''}
                     onChange={(e) => updateDraft(i, { occurred_at: e.target.value ? localInputToIso(e.target.value) : null })} />
              <input className="input" style={{ flex: 1, minWidth: 120 }} maxLength={200}
                     value={d.note ?? ''} placeholder="备注"
                     onChange={(e) => updateDraft(i, { note: e.target.value })} />
              <button className="btn-inline danger draft-remove"
                      onClick={() => setDrafts((prev) => prev.filter((_, x) => x !== i))}>
                <Icon name="x" size={14} />移除
              </button>
            </div>
          ))}
          <div className="flex gap8 mt16">
            <button className="btn btn-primary" disabled={confirmBusy}
                    onClick={() => void confirmDrafts()}>
              {confirmBusy ? '入账中…' : `确认全部入账（${drafts.length} 笔）`}
            </button>
            <button className="btn btn-outline" disabled={confirmBusy} onClick={clearDrafts}>
              放弃草稿
            </button>
          </div>
          <p className="small muted mt8">确认前不会写入任何账单；取消/失败均不影响已有数据。</p>
        </div>
      )}
    </Card>
  )

  function updateDraft(index: number, patch: Partial<DraftItem>) {
    setDrafts((prev) => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)))
  }
}
