import { supabase } from './supabase.ts'

const LONGEST = 1280

/** Makes a photo small enough to store. Redrawing it also drops hidden details, such as where it was taken. */
export async function shrink(file: File): Promise<Blob> {
  const link = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = link
    await image.decode()
    const scale = Math.min(1, LONGEST / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(image.naturalWidth * scale)
    canvas.height = Math.round(image.naturalHeight * scale)
    const pen = canvas.getContext('2d')!
    pen.fillStyle = '#fff'
    pen.fillRect(0, 0, canvas.width, canvas.height)
    pen.drawImage(image, 0, 0, canvas.width, canvas.height)
    const small = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.75))
    if (!small) throw new Error('No picture came out.')
    return small
  } finally {
    URL.revokeObjectURL(link)
  }
}

/** Saves a photo privately. Sending the same one again is fine. */
export async function sendPhoto(path: string, photo: Blob): Promise<boolean> {
  const { error } = await supabase.storage.from('proof').upload(path, photo, { contentType: 'image/jpeg' })
  return !error || /exists|duplicate/i.test(error.message)
}

/** A link that opens a private photo for five minutes. */
export async function photoLink(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from('proof').createSignedUrl(path, 300)
  return data?.signedUrl ?? null
}
