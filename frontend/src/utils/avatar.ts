// 头像：原生相册选图 → 应用内裁剪 → 256×256 JPEG。
// 注意：相机插件 allowEditing 会拉起系统「打开方式」选择器（相册 / 编辑并分享），
// 因此这里一律关闭系统裁剪，改用 AvatarCrop 自己裁。
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera'

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('图片读取失败'))
    reader.readAsDataURL(file)
  })
}

/** 原生相册选图，返回原图 data URL；用户取消返回 null。 */
export async function pickGalleryImage(): Promise<string | null> {
  const photo = await Camera.getPhoto({
    quality: 90,
    resultType: CameraResultType.Base64,
    source: CameraSource.Photos,
    correctOrientation: true,
    allowEditing: false,
  })
  if (!photo.base64String) return null
  const format = photo.format === 'png' ? 'png' : 'jpeg'
  return `data:image/${format};base64,${photo.base64String}`
}

export interface CropTransform {
  /** 裁剪舞台边长（px） */
  stage: number
  /** 用户缩放倍数，1 = 铺满整个圆 */
  zoom: number
  /** 图片相对舞台中心的位移（px） */
  ox: number
  oy: number
}

/** 把用户拖动/缩放后的可见区域画成正方形头像，控制数据库体积。 */
export function cropAvatar(img: HTMLImageElement, t: CropTransform, size = 256): string {
  const iw = img.naturalWidth || img.width
  const ih = img.naturalHeight || img.height
  if (!iw || !ih) throw new Error('图片读取失败')
  const stage = Math.max(1, t.stage)
  const scale = (stage / Math.min(iw, ih)) * t.zoom
  const sw = stage / scale
  const sh = stage / scale
  const cx = iw / 2 - t.ox / scale
  const cy = ih / 2 - t.oy / scale
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法处理图片')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, cx - sw / 2, cy - sh / 2, sw, sh, 0, 0, size, size)
  return canvas.toDataURL('image/jpeg', 0.88)
}
