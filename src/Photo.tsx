import { useEffect, useState } from 'react'
import { photoLink } from './lib/photo.ts'
import { Dialog } from './parts.tsx'

export function PhotoButton({ path }: { path: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="link" onClick={() => setOpen(true)}>See photo</button>
      {open && <Photo path={path} onClose={() => setOpen(false)} />}
    </>
  )
}

function Photo({ path, onClose }: { path: string; onClose: () => void }) {
  const [link, setLink] = useState<string | null>()
  useEffect(() => { void photoLink(path).then(setLink) }, [path])
  return (
    <Dialog title="Photo" onClose={onClose}>
      {link === undefined && <p className="soft" role="status">Loading…</p>}
      {link === null && <p className="err" role="alert">Can’t load this photo. Close it and try again.</p>}
      {link && <img className="photo" src={link} alt="What went wrong" onError={() => setLink(null)} />}
    </Dialog>
  )
}
