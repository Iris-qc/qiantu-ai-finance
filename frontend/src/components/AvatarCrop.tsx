import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cropAvatar } from '../utils/avatar'

const MAX_ZOOM = 3

function stageSize() {
  const vw = typeof window === 'undefined' ? 360 : window.innerWidth
  const vh = typeof window === 'undefined' ? 640 : window.innerHeight
  return Math.round(Math.max(200, Math.min(vw - 56, 340, vh * 0.55)))
}

interface Props {
  /** 待裁剪的原图 data URL */
  src: string
  onCancel: () => void
  /** 裁好的 256×256 JPEG data URL */
  onDone: (dataUrl: string) => void
}

/** 应用内头像裁剪：拖动 + 双指/滑杆缩放，圆形取景，避免系统「打开方式」弹窗。 */
export default function AvatarCrop({ src, onCancel, onDone }: Props) {
  const imgRef = useRef<HTMLImageElement>(null)
  const [stage, setStage] = useState(stageSize)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [err, setErr] = useState('')
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ dist: number; zoom: number } | null>(null)
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)

  // 1 = 短边铺满取景圆；图片按此比例缩放后再乘用户缩放倍数
  const baseScale = size.w && size.h ? stage / Math.min(size.w, size.h) : 1

  const clampOffset = useCallback((x: number, y: number, z: number) => {
    if (!size.w || !size.h) return { x: 0, y: 0 }
    const maxX = Math.max(0, (size.w * baseScale * z - stage) / 2)
    const maxY = Math.max(0, (size.h * baseScale * z - stage) / 2)
    return {
      x: Math.min(maxX, Math.max(-maxX, x)),
      y: Math.min(maxY, Math.max(-maxY, y)),
    }
  }, [baseScale, size.w, size.h, stage])

  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prevOverflow }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  useEffect(() => {
    const onResize = () => {
      setStage(stageSize())
      setOffset((o) => clampOffset(o.x, o.y, zoom))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [clampOffset, zoom])

  function applyZoom(next: number) {
    const z = Math.min(MAX_ZOOM, Math.max(1, next))
    setZoom(z)
    setOffset((o) => clampOffset(o.x, o.y, z))
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 1) {
      drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y }
      pinch.current = null
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom }
      drag.current = null
    }
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1
      applyZoom(pinch.current.zoom * (dist / pinch.current.dist))
      return
    }
    const d = drag.current
    if (!d) return
    setOffset(clampOffset(d.ox + (e.clientX - d.x), d.oy + (e.clientY - d.y), zoom))
  }

  function onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinch.current = null
    if (pointers.current.size === 0) drag.current = null
  }

  function confirm() {
    const img = imgRef.current
    if (!img || !size.w) return
    try {
      onDone(cropAvatar(img, { stage, zoom, ox: offset.x, oy: offset.y }))
    } catch {
      setErr('这张图片处理失败，请换一张')
    }
  }

  return createPortal(
    <div className="crop-mask" role="dialog" aria-label="裁剪头像">
      <div className="crop-top">
        <button type="button" className="crop-text-btn" onClick={onCancel}>取消</button>
        <strong>移动和缩放</strong>
        <button type="button" className="crop-text-btn primary" onClick={confirm} disabled={!size.w}>
          完成
        </button>
      </div>

      <div
        className="crop-stage"
        style={{ width: stage, height: stage }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <img
          ref={imgRef}
          src={src}
          alt=""
          draggable={false}
          className="crop-img"
          style={{
            width: size.w ? size.w * baseScale : stage,
            height: size.h ? size.h * baseScale : stage,
            opacity: size.w ? 1 : 0,
            transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
          }}
          onLoad={(e) => {
            const el = e.currentTarget
            setSize({ w: el.naturalWidth, h: el.naturalHeight })
            setZoom(1)
            setOffset({ x: 0, y: 0 })
          }}
          onError={() => setErr('图片读取失败，请换一张')}
        />
        <div className="crop-ring" />
      </div>

      <div className="crop-zoom">
        <span className="crop-zoom-sign">−</span>
        <input
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={zoom}
          aria-label="缩放图片"
          onChange={(e) => applyZoom(Number(e.target.value))}
        />
        <span className="crop-zoom-sign">＋</span>
      </div>

      {err
        ? <p className="crop-tip crop-tip-error">{err}</p>
        : <p className="crop-tip">双指缩放，拖动调整位置</p>}
    </div>,
    document.body,
  )
}
