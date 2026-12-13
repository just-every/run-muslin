import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { requireCapture } from './errors.mjs'

export async function describeFile(dir, file, mediaType) {
  const hash = createHash('sha256')
  const path = join(dir, file)
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  const { size } = await stat(path)
  requireCapture(size > 0, 'empty_capture_output')
  return { file, mediaType, bytes: size, sha256: hash.digest('hex') }
}

export async function retainOriginals(work, recording, signal) {
  const dir = join(work, 'original')
  await mkdir(dir, { mode: 0o700 })
  const names = (await readdir(work)).filter(name => name !== 'original').sort()
  const files = []
  for (const name of names) {
    signal.throwIfAborted()
    await rename(join(work, name), join(dir, name))
    const mediaType = name.endsWith('.png') ? 'image/png' : name.endsWith('.mp4') ? 'video/mp4' : 'text/plain'
    files.push(await describeFile(dir, name, mediaType))
  }
  const input = basename(recording.input)
  const index = JSON.stringify({ input, files }) + '\n'
  await writeFile(join(dir, 'index.json'), index, { flag: 'wx', signal })
  return { dir, input: join(dir, input), sha256: createHash('sha256').update(index).digest('hex'), files: files.length }
}
