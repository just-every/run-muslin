import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { PNG } from 'pngjs'

function sample() {
  const image = new PNG({width: 16, height: 16})
  const color = randomBytes(3)
  for (let i = 0; i < image.data.length; i += 4) {
    image.data.set(color, i)
    image.data[i + 3] = 255
  }
  return PNG.sync.write(image)
}

export default function samples() {
  const frame = sample()
  return {values: {
    asset: sample().toString('base64'), frame: frame.toString('base64'),
    takeId: randomUUID(), frameBytes: frame.byteLength,
    frameHash: createHash('sha256').update(frame).digest('hex'),
    importImage: sample().toString('base64'), importSet: randomUUID(),
    requestKey: randomUUID(), renderKey: randomUUID()
  }}
}
