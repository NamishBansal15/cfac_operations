import { useState } from 'react'
import { useMe } from '../lib/me.ts'
import { sendPhoto, shrink } from '../lib/photo.ts'
import { supabase, type Printer } from '../lib/supabase.ts'
import { sendEmails } from '../lib/tasks.ts'
import { friendlyError, savingError } from '../lib/text.ts'
import { rowsOf, useList } from '../lib/useList.ts'
import { Dialog, useToast } from '../parts.tsx'
import { PhotoButton } from '../Photo.tsx'
import { FormError, useSubmit } from './SignedOut.tsx'

type Step = { id: string; sort: number; title: string; body: string; video: string }
type Question = { id: string; sort: number; question: string; choices: string[] }
type Course = { person_id: string; quiz_at: string | null; photo: string | null; status: 'learning' | 'waiting' | 'approved' | 'again'; note: string }
type PrintFile = { id: string; name: string; printer_id: string; path: string; note: string }
type Open = { to: 'step'; step?: Step } | { to: 'question'; question?: Question } | { to: 'file'; file?: PrintFile } | { to: 'quiz' } | { to: 'photo' } | { to: 'review'; course: Course }

const read = async () => {
  const [steps, questions, progress, files, printers, owned, people, required] = await Promise.all([
    supabase.from('course_steps').select('id, sort, title, body, video').eq('active', true).order('sort').order('id'),
    supabase.from('quiz_questions').select('id, sort, question, choices').eq('active', true).order('sort').order('id'),
    supabase.from('course_progress').select('person_id, quiz_at, photo, status, note'),
    supabase.from('print_files').select('id, name, printer_id, path, note').eq('active', true).order('name').order('id'),
    supabase.from('printers').select('*').order('name'),
    supabase.from('person_printers').select('*'),
    supabase.from('people').select('id, name, role_key').eq('active', true).order('name'),
    supabase.from('settings').select('value').eq('key', 'course_required'),
  ])
  return {
    steps: rowsOf<Step[]>(steps), questions: rowsOf<Question[]>(questions), progress: rowsOf<Course[]>(progress), files: rowsOf<PrintFile[]>(files),
    printers: rowsOf<Printer[]>(printers), owned: rowsOf<{ person_id: string; printer_id: string }[]>(owned),
    people: rowsOf<{ id: string; name: string }[]>(people), required: Number(rowsOf<{ value: number }[]>(required)[0]?.value) > 0,
  }
}

/** How to make a clicker, and the files to print the parts. Admins write both here. */
export function Guides() {
  const me = useMe()
  const manage = me.can('guides.manage')
  const { data, failed, load } = useList(read)
  const [open, setOpen] = useState<Open>()
  const [everyPrinter, setEveryPrinter] = useState(false)
  const [toast, say] = useToast()
  const done = (message: string) => { setOpen(undefined); say(message); void load() }
  const close = () => setOpen(undefined)

  if (!data) {
    return failed
      ? <p className="err" role="alert">Can’t load the guides. <button className="link" onClick={() => void load()}>Try again</button></p>
      : <p className="soft" role="status">Loading…</p>
  }
  const mine = data.progress.find((p) => p.person_id === me.person.id)
  const waiting = data.progress.filter((p) => p.status === 'waiting')
  const nameOf = (id: string) => data.people.find((p) => p.id === id)?.name ?? 'Someone'
  const myPrinters = data.owned.filter((o) => o.person_id === me.person.id).map((o) => o.printer_id)
  const narrowed = !manage && !everyPrinter && myPrinters.length > 0
  const files = data.files.filter((f) => !narrowed || myPrinters.includes(f.printer_id))
  const download = async (file: PrintFile) => {
    const { data: link } = await supabase.storage.from('prints').createSignedUrl(file.path, 300, { download: file.path.split('/').pop()! })
    if (link) window.location.assign(link.signedUrl)
    else say('Can’t get that file. Try again.')
  }
  const turn = async () => {
    const { data: saved, error } = await supabase.from('settings').update({ value: data.required ? 0 : 1 }).eq('key', 'course_required').select('key')
    done(error || saved.length !== 1 ? 'That wasn’t saved. Try again.' : data.required ? 'Volunteers can log clickers without the course.' : 'Volunteers now need an approved first clicker.')
  }

  return (
    <>
      <h1>Guides</h1>
      {failed && <p className="err" role="alert">Can’t refresh this page. <button className="link" onClick={() => void load()}>Try again</button></p>}
      {manage && waiting.length > 0 && (
        <section>
          <h2>First clickers to check</h2>
          <div className="list">
            {waiting.map((p) => (
              <button key={p.person_id} className="row" onClick={() => setOpen({ to: 'review', course: p })}>
                <span className="grow"><span className="name">{nameOf(p.person_id)}</span></span><span className="link" aria-hidden="true">Check</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <section>
        <h2>How to make a clicker</h2>
        {data.steps.length === 0 && <p className="note">{manage ? 'Add the first step below.' : 'The steps aren’t written yet. Ask an admin to show you.'}</p>}
        <ol className="steps">
          {data.steps.map((s) => (
            <li key={s.id}>
              <b>{s.title}</b>
              {s.body && <p className="lines">{s.body}</p>}
              {s.video && <a className="link" href={s.video} target="_blank" rel="noreferrer">Watch the video</a>}
              {manage && <button className="link" aria-label={`Edit ${s.title}`} onClick={() => setOpen({ to: 'step', step: s })}>Edit</button>}
            </li>
          ))}
        </ol>
        {manage && <button className="btn alt" onClick={() => setOpen({ to: 'step' })}>Add a step</button>}
        {!manage && data.steps.length > 0 && (
          <div className="note stack">
            {mine?.status === 'approved' ? <b>You finished the course.</b>
              : mine?.status === 'waiting' ? <p>An admin is checking your first clicker.</p>
              : !mine?.quiz_at ? <><p>Read the steps, then take the short quiz.</p><button className="btn" onClick={() => setOpen({ to: 'quiz' })}>Take the quiz</button></>
              : <>
                  <p>{mine.status === 'again' ? `Have another try at your first clicker.${mine.note ? ` “${mine.note}”` : ''}` : 'You passed the quiz. Now make one clicker and send a photo of it.'}</p>
                  <button className="btn" onClick={() => setOpen({ to: 'photo' })}>Send a photo</button>
                </>}
            {data.required && mine?.status !== 'approved' && <p className="soft">You can log assembled clickers once an admin approves your photo.</p>}
          </div>
        )}
      </section>
      {manage && (
        <section>
          <h2>Quiz</h2>
          <p className="soft">People see these after reading the steps.</p>
          <div className="list">
            {data.questions.map((q) => (
              <button key={q.id} className="row" aria-label={`Edit ${q.question}`} onClick={() => setOpen({ to: 'question', question: q })}>
                <span className="grow">{q.question}</span><span className="link" aria-hidden="true">Edit</span>
              </button>
            ))}
          </div>
          <div className="chips">
            <button className="btn alt" onClick={() => setOpen({ to: 'question' })}>Add a question</button>
            <button className="btn alt" onClick={() => void turn()}>{data.required ? 'Stop requiring the course' : 'Require the course'}</button>
          </div>
          <p className="soft">{data.required ? 'Volunteers need an approved first clicker before they can log assembled ones.' : 'The course is optional right now.'}</p>
        </section>
      )}
      <section>
        <h2>Print files</h2>
        {narrowed && <p className="soft">Showing files for your printer. <button className="link" onClick={() => setEveryPrinter(true)}>Show all</button></p>}
        {files.length === 0 && <p className="note">{narrowed ? 'There are no files for your printer yet.' : 'No files yet.'}</p>}
        <div className="list">
          {files.map((f) => (
            <div key={f.id} className="row">
              <span className="grow"><span className="name">{f.name}</span><small>{[data.printers.find((p) => p.id === f.printer_id)?.name, f.note].filter(Boolean).join(' · ')}</small></span>
              {manage && <button className="link" aria-label={`Edit ${f.name}`} onClick={() => setOpen({ to: 'file', file: f })}>Edit</button>}
              <button className="btn alt" aria-label={`Download ${f.name}`} onClick={() => void download(f)}>Download</button>
            </div>
          ))}
        </div>
        {manage && (data.printers.some((p) => p.active)
          ? <button className="btn alt" onClick={() => setOpen({ to: 'file' })}>Add a file</button>
          : <p className="soft">Add your printers first, on <a href="#/options">Colors and settings</a>.</p>)}
      </section>
      {open?.to === 'step' && <StepForm step={open.step} next={(data.steps.at(-1)?.sort ?? 0) + 10} onClose={close} onDone={done} />}
      {open?.to === 'question' && <QuestionForm question={open.question} next={(data.questions.at(-1)?.sort ?? 0) + 10} onClose={close} onDone={done} />}
      {open?.to === 'file' && <FileForm file={open.file} printers={data.printers.filter((p) => p.active)} onClose={close} onDone={done} />}
      {open?.to === 'quiz' && <Quiz questions={data.questions} onClose={close} onDone={done} />}
      {open?.to === 'photo' && <FirstClicker onClose={close} onDone={done} />}
      {open?.to === 'review' && <Review course={open.course} name={nameOf(open.course.person_id)} onClose={close} onDone={done} />}
      {toast}
    </>
  )
}

type Common = { onClose: () => void; onDone: (message: string) => void }
const gone = 'That wasn’t saved. You may no longer be an admin.'

/** Adds a row, or changes one, and says what went wrong. */
async function save(table: string, id: string | undefined, values: object) {
  const { data, error } = id ? await supabase.from(table).update(values).eq('id', id).select('id') : await supabase.from(table).insert(values).select('id')
  return error ? friendlyError(error) : data.length === 1 ? '' : gone
}

function Remove({ table, id, what, onDone }: { table: string; id: string; what: string; onDone: (message: string) => void }) {
  const [asking, setAsking] = useState(false)
  const { busy, error, onSubmit } = useSubmit(async () => (await save(table, id, { active: false })) || onDone('Removed.'))
  return (
    <form className="access" onSubmit={onSubmit}>
      {asking ? <button key="yes" className="btn danger" disabled={busy}>Yes, remove it</button> : <button key="ask" type="button" className="btn danger" onClick={() => setAsking(true)}>{`Remove this ${what}`}</button>}
      <FormError>{error}</FormError>
    </form>
  )
}

function StepForm({ step, next, onClose, onDone }: Common & { step?: Step | undefined; next: number }) {
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const text = (name: string) => String(form.get(name)).trim()
    if (!text('title')) return 'Enter a title.'
    if (text('video') && !/^https:\/\/\S+$/.test(text('video'))) return 'The video link should start with https://'
    return (await save('course_steps', step?.id, { title: text('title'), body: text('body'), video: text('video'), sort: Number(text('sort')) })) || onDone('Saved.')
  })
  return (
    <Dialog title={step ? 'Edit step' : 'Add a step'} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        <label>Title<input name="title" defaultValue={step?.title} maxLength={80} autoComplete="off" /></label>
        <label>What to do<textarea name="body" defaultValue={step?.body} maxLength={4000} rows={7} /></label>
        <label>Video link (optional)<input name="video" type="url" defaultValue={step?.video} placeholder="https://" /></label>
        <label>Order (lower comes first)<input name="sort" type="number" step="1" defaultValue={step?.sort ?? next} /></label>
        <FormError>{error}</FormError>
        <div className="end"><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
      {step && <Remove table="course_steps" id={step.id} what="step" onDone={onDone} />}
    </Dialog>
  )
}

function QuestionForm({ question, next, onClose, onDone }: Common & { question?: Question | undefined; next: number }) {
  const [choices, setChoices] = useState(question?.choices ?? ['', '', ''])
  const [answer, setAnswer] = useState<number>()
  // The right answers are kept apart, so people taking the quiz can't look them up.
  const { failed } = useList(async () => {
    if (!question) return
    const all = rowsOf<{ id: string; answer: number }[]>(await supabase.rpc('quiz_answers'))
    setAnswer((now) => now ?? all.find((a) => a.id === question.id)!.answer - 1)
  })
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const words = String(form.get('question')).trim()
    const kept = choices.map((c, i) => ({ text: c.trim(), right: i === answer })).filter((c) => c.text)
    if (!words) return 'Enter the question.'
    if (kept.length < 2) return 'Enter at least two choices.'
    if (!kept.some((c) => c.right)) return 'Pick which choice is right.'
    return (await save('quiz_questions', question?.id, {
      question: words, choices: kept.map((c) => c.text), answer: kept.findIndex((c) => c.right) + 1, sort: question?.sort ?? next,
    })) || onDone('Saved.')
  })
  return (
    <Dialog title={question ? 'Edit question' : 'Add a question'} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        <label>Question<input name="question" defaultValue={question?.question} maxLength={300} autoComplete="off" /></label>
        <fieldset className="stack">
          <legend>Choices. Tap the circle beside the right one.</legend>
          {choices.map((c, i) => (
            <div key={i} className="choice">
              <input type="radio" name="right" aria-label={`Choice ${i + 1} is right`} checked={answer === i} onChange={() => setAnswer(i)} />
              <input aria-label={`Choice ${i + 1}`} value={c} maxLength={200} onChange={(e) => setChoices(choices.map((x, at) => (at === i ? e.target.value : x)))} />
            </div>
          ))}
        </fieldset>
        {choices.length < 6 && <button type="button" className="link" onClick={() => setChoices([...choices, ''])}>Add a choice</button>}
        <FormError>{failed ? 'Can’t load the right answer. Pick it again before saving.' : error}</FormError>
        <div className="end"><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
      {question && <Remove table="quiz_questions" id={question.id} what="question" onDone={onDone} />}
    </Dialog>
  )
}

function FileForm({ file, printers, onClose, onDone }: Common & { file?: PrintFile | undefined; printers: Printer[] }) {
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const values = { name: String(form.get('name')).trim(), printer_id: String(form.get('printer')), note: String(form.get('note')).trim() }
    if (!values.name) return 'Enter a name.'
    if (!values.printer_id) return 'Choose a printer.'
    if (file) return (await save('print_files', file.id, values)) || onDone('Saved.')
    const picked = form.get('file') as File
    if (!picked?.size) return 'Choose a file.'
    if (picked.size > 50 * 1024 * 1024) return 'That file is over 50 MB. Try a smaller one.'
    const path = `${crypto.randomUUID()}/${picked.name.replace(/[^\w.-]+/g, '-').slice(-80)}`
    const { error } = await supabase.storage.from('prints').upload(path, picked)
    if (error) return 'The file didn’t send. Check your connection and try again.'
    const problem = await save('print_files', undefined, { ...values, path })
    if (problem) await supabase.storage.from('prints').remove([path])
    return problem || onDone('Added.')
  })
  return (
    <Dialog title={file ? 'Edit file' : 'Add a print file'} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        {!file && <label>File, already sliced for one printer<input name="file" type="file" /></label>}
        <label>Name<input name="name" defaultValue={file?.name} maxLength={80} autoComplete="off" placeholder="Clicker flowers, plate of 12" /></label>
        <label>
          Printer
          <select name="printer" defaultValue={file?.printer_id ?? (printers.length === 1 ? printers[0]!.id : '')}>
            <option value="" disabled>Choose…</option>
            {printers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>Note (optional)<input name="note" defaultValue={file?.note} maxLength={300} autoComplete="off" /></label>
        <FormError>{error}</FormError>
        <div className="end"><button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Save'}</button></div>
      </form>
      {file && <Remove table="print_files" id={file.id} what="file" onDone={(message) => {
        void supabase.storage.from('prints').remove([file.path]) // Frees the space. The free plan has 1 GB.
        onDone(message)
      }} />}
    </Dialog>
  )
}

function Quiz({ questions, onClose, onDone }: Common & { questions: Question[] }) {
  const [answers, setAnswers] = useState<Record<string, number>>({})
  const [wrong, setWrong] = useState<string[]>([])
  const { busy, error, onSubmit } = useSubmit(async () => {
    if (questions.some((q) => !answers[q.id])) return 'Answer every question.'
    const { data, error } = await supabase.rpc('take_quiz', { answers })
    if (error) return savingError(error)
    if (data.length === 0) return onDone('You passed! Now make your first clicker.')
    setWrong(data)
    return `${data.length} to fix. Look at the steps again if you’re not sure.`
  })
  return (
    <Dialog title="Quiz" onClose={onClose}>
      <form onSubmit={onSubmit}>
        {questions.length === 0 && <p>There are no questions yet, so you’re done with this part.</p>}
        {questions.map((q) => (
          <fieldset key={q.id} className="stack">
            <legend>{q.question}</legend>
            {q.choices.map((c, i) => (
              <label key={i} className="choice">
                <input type="radio" name={q.id} checked={answers[q.id] === i + 1} onChange={() => { setAnswers({ ...answers, [q.id]: i + 1 }); setWrong(wrong.filter((w) => w !== q.id)) }} />
                {c}
              </label>
            ))}
            {wrong.includes(q.id) && <p className="err">Not quite. Try another one.</p>}
          </fieldset>
        ))}
        <FormError>{error}</FormError>
        <div className="end"><button className="btn" disabled={busy}>{busy ? 'Checking…' : questions.length ? 'Check my answers' : 'Next'}</button></div>
      </form>
    </Dialog>
  )
}

function FirstClicker({ onClose, onDone }: Common) {
  const me = useMe()
  const [photo, setPhoto] = useState<{ path: string; blob: Blob }>()
  const [problem, setProblem] = useState('')
  const { busy, error, onSubmit } = useSubmit(async () => {
    if (!photo) return 'Add a photo first.'
    if (!(await sendPhoto(photo.path, photo.blob))) return 'The photo didn’t send. Check your connection and try again.'
    const { error } = await supabase.rpc('send_first_clicker', { picture: photo.path })
    if (error) return savingError(error)
    onDone('Sent. An admin will take a look.')
    sendEmails()
  })
  const take = async (file: File | undefined) => {
    if (!file) return
    setProblem('')
    try {
      setPhoto({ blob: await shrink(file), path: `${me.person.user_id}/${crypto.randomUUID()}.jpg` })
    } catch {
      setProblem('That file can’t be read as a photo. Try taking a new one.')
    }
  }
  return (
    <Dialog title="Your first clicker" onClose={onClose}>
      <form onSubmit={onSubmit}>
        <label>Photo of your clicker<input type="file" accept="image/*" onChange={(e) => void take(e.target.files?.[0])} /></label>
        <FormError>{problem || error}</FormError>
        <div className="end"><button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send it'}</button></div>
      </form>
    </Dialog>
  )
}

function Review({ course, name, onClose, onDone }: Common & { course: Course; name: string }) {
  const [note, setNote] = useState('')
  const answer = (good: boolean) => async () => {
    const { error } = await supabase.rpc('review_first_clicker', { person: course.person_id, good, words: note })
    if (error) return savingError(error)
    onDone(good ? `${name} is approved.` : `${name} will try again.`)
    sendEmails()
  }
  const yes = useSubmit(answer(true))
  const no = useSubmit(answer(false))
  return (
    <Dialog title={`${name}’s first clicker`} onClose={onClose}>
      {course.photo && <PhotoButton path={course.photo} />}
      <label>Note to them (optional)<input value={note} maxLength={300} autoComplete="off" onChange={(e) => setNote(e.target.value)} /></label>
      <FormError>{yes.error || no.error}</FormError>
      <div className="end">
        <form onSubmit={no.onSubmit}><button className="btn alt" disabled={no.busy || yes.busy}>Try again</button></form>
        <form onSubmit={yes.onSubmit}><button className="btn" disabled={no.busy || yes.busy}>Approve</button></form>
      </div>
    </Dialog>
  )
}
