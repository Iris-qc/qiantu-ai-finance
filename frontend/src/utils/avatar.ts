// 头像选择：原生端用 Capacitor Camera，网页端用文件选择；统一裁剪为 256×256 JPEG。
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera'

export type AvatarSource = 'camera' | 'gallery'

/** 把任意图片 data URL 居中裁剪并压缩，控制数据库存储体积。 */
export function normalizeAvatar(dataUrl: string, size = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const side = Math.min(img.width, img.height)
      const sx = (img.width - side) / 2
      const sy = (img.height - side) / 2
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      const ctx = canvas.getContext('2d')
      if (!ctx) { reject(new Error('无法处理图片')); return }
      ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size)
      resolve(canvas.toDataURL('image/jpeg', 0.8))
    }
    img.onerror = () => reject(new Error('图片读取失败'))
    img.src = dataUrl
  })
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('图片读取失败'))
    reader.readAsDataURL(file)
  })
}

/** 原生相机/相册；用户取消时返回 null，不打扰。 */
export async function pickNativeAvatar(source: AvatarSource): Promise<string | null> {
  const photo = await Camera.getPhoto({
    quality: 85,
    resultType: CameraResultType.Base64,
    source: source === 'camera' ? CameraSource.Camera : CameraSource.Photos,
    correctOrientation: true,
    allowEditing: true,
  })
  if (!photo.base64String) return null
  const format = photo.format === 'png' ? 'png' : 'jpeg'
  return `data:image/${format};base64,${photo.base64String}`
}
