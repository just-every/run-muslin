import { fourCC, view } from './binary.ts';

type Box = { type: string; offset: number; start: number; end: number };

function boxes(bytes: Uint8Array, data: DataView, start: number, end: number): Box[] | undefined {
  const result: Box[] = [];
  for (let offset = start; offset < end;) {
    if (offset + 8 > end || result.length >= 32768) return;
    let size = data.getUint32(offset);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > end) return;
      size = Number(data.getBigUint64(offset + 8));
      header = 16;
    } else if (!size) {
      size = end - offset;
    }
    if (size < header || size > end - offset) return;
    result.push({ type: fourCC(bytes, offset + 4), offset, start: offset + header, end: offset + size });
    offset += size;
  }
  return result;
}

const brands = new Set(['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'iso7', 'iso8', 'iso9',
  'mp41', 'mp42', 'avc1', 'M4V ', 'M4A ', 'dash', 'cmfc', 'cmfs', 'MSNV']);
const visual = new Set(['avc1', 'avc3', 'hvc1', 'hev1', 'av01', 'vp08', 'vp09', 'mp4v', 'dvhe', 'dvh1']);
const audio = new Set(['mp4a', 'Opus', 'fLaC', 'alac', 'ac-3', 'ec-3', 'ipcm', 'fpcm']);

function find(boxes: Box[], type: string): Box | undefined {
  return boxes.find((box) => box.type === type);
}

function fullVersion(data: DataView, box: Box): number {
  return box.end - box.start >= 4 ? data.getUint8(box.start) : -1;
}

function inMedia(media: Box[], offset: number, size: number): boolean {
  if (size <= 0) return false;
  let low = 0;
  let high = media.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (media[mid].start <= offset) low = mid + 1;
    else high = mid;
  }
  return low > 0 && offset + size <= media[low - 1].end;
}

function regularSamples(data: DataView, table: Box[], media: Box[]): boolean {
  const sizes = find(table, 'stsz') ?? find(table, 'stz2');
  const map = find(table, 'stsc');
  const offsets = find(table, 'stco') ?? find(table, 'co64');
  if (!sizes || !map || !offsets || sizes.end - sizes.start < 12 ||
      map.end - map.start < 8 || offsets.end - offsets.start < 8) return false;
  const count = data.getUint32(sizes.start + 8);
  const fixed = sizes.type === 'stsz' ? data.getUint32(sizes.start + 4) : 0;
  const bits = sizes.type === 'stz2' ? data.getUint8(sizes.start + 7) : 32;
  const stride = offsets.type === 'stco' ? 4 : 8;
  const mappings = data.getUint32(map.start + 4);
  const chunks = data.getUint32(offsets.start + 4);
  if (!count || !mappings || !chunks || mappings > chunks || ![4, 8, 16, 32].includes(bits) ||
      sizes.start + 12 + (fixed ? 0 : Math.ceil(count * bits / 8)) !== sizes.end ||
      map.start + 8 + mappings * 12 !== map.end || offsets.start + 8 + chunks * stride !== offsets.end ||
      data.getUint32(map.start + 8) !== 1) return false;

  let sample = 0;
  let entry = map.start + 8;
  for (let chunk = 1; chunk <= chunks; chunk++) {
    if (entry + 12 < map.end && data.getUint32(entry + 12) === chunk) entry += 12;
    const samples = data.getUint32(entry + 4);
    if (!samples || sample + samples > count || !data.getUint32(entry + 8)) return false;
    const position = offsets.start + 8 + (chunk - 1) * stride;
    const offset = stride === 4 ? data.getUint32(position) : Number(data.getBigUint64(position));
    let length = fixed * samples;
    const endSample = sample + samples;
    for (; !fixed && sample < endSample; sample++) {
      const start = sizes.start + 12;
      if (bits === 32) length += data.getUint32(start + sample * 4);
      else if (bits === 16) length += data.getUint16(start + sample * 2);
      else if (bits === 8) length += data.getUint8(start + sample);
      else length += (data.getUint8(start + (sample >>> 1)) >>> (sample % 2 ? 0 : 4)) & 15;
    }
    if (!inMedia(media, offset, length)) return false;
    sample = endSample;
  }
  return entry + 12 === map.end && sample === count;
}

function fragmentRuns(data: DataView, traf: Box[], base: number, defaultSize: number, media: Box[]): number | undefined {
  let position = base;
  for (const run of traf.filter((box) => box.type === 'trun')) {
    if (run.end - run.start < 8 || fullVersion(data, run) > 1) return;
    const flags = data.getUint32(run.start) & 0xffffff;
    const samples = data.getUint32(run.start + 4);
    let start = run.start + 8;
    if (flags & 1) {
      if (start + 4 > run.end) return;
      position = base + data.getInt32(start);
      start += 4;
    }
    if (flags & 4) start += 4;
    const duration = flags & 0x100 ? 4 : 0;
    const sampleSize = flags & 0x200 ? 4 : 0;
    const stride = duration + sampleSize + (flags & 0x400 ? 4 : 0) + (flags & 0x800 ? 4 : 0);
    if (start + stride * samples !== run.end) return;
    let length = samples * defaultSize;
    if (sampleSize) {
      length = 0;
      for (let i = 0; i < samples; i++) length += data.getUint32(start + i * stride + duration);
    }
    if (samples && !inMedia(media, position, length)) return;
    position += length;
  }
  return position;
}

export function isMp4(bytes: Uint8Array, kind: 'video' | 'audio'): boolean {
  const data = view(bytes);
  const root = boxes(bytes, data, 0, bytes.length);
  if (!root) return false;
  const children = (box: Box) => boxes(bytes, data, box.start, box.end);
  const ftyp = find(root, 'ftyp');
  const moov = find(root, 'moov');
  const media = root.filter((box) => box.type === 'mdat' && box.end > box.start);
  if (!ftyp || !moov || !media.length || ftyp.end - ftyp.start < 8 || (ftyp.end - ftyp.start) % 4) return false;
  let compatible = brands.has(fourCC(bytes, ftyp.start));
  for (let pos = ftyp.start + 8; pos < ftyp.end && !compatible; pos += 4) {
    compatible = brands.has(fourCC(bytes, pos));
  }
  const movie = children(moov);
  if (!compatible || !movie) return false;

  const trackIds = new Set<number>();
  const matching = new Set<number>();
  let hasSamples = false;
  for (const track of movie.filter((box) => box.type === 'trak')) {
    const items = children(track);
    const tkhd = items && find(items, 'tkhd');
    const mdiaBox = items && find(items, 'mdia');
    const mdia = mdiaBox && children(mdiaBox);
    const hdlr = mdia && find(mdia, 'hdlr');
    if (!tkhd || !mdia || !hdlr || hdlr.end - hdlr.start < 24) return false;
    const version = fullVersion(data, tkhd);
    const idOffset = tkhd.start + (version === 1 ? 20 : 12);
    if ((version !== 0 && version !== 1) || idOffset + 4 > tkhd.end) return false;
    const id = data.getUint32(idOffset);
    if (!id || trackIds.has(id)) return false;
    trackIds.add(id);

    const handler = fourCC(bytes, hdlr.start + 8);
    if (kind === 'audio' && handler === 'vide') return false;
    if (handler !== (kind === 'video' ? 'vide' : 'soun')) continue;
    const minfBox = find(mdia, 'minf');
    const minf = minfBox && children(minfBox);
    const stblBox = minf && find(minf, 'stbl');
    const table = stblBox && children(stblBox);
    const stsd = table && find(table, 'stsd');
    if (!table || !stsd || stsd.end - stsd.start < 8) return false;
    const entries = boxes(bytes, data, stsd.start + 8, stsd.end);
    if (!entries?.length || entries.length !== data.getUint32(stsd.start + 4) || !entries.some((entry) =>
      kind === 'video'
        ? visual.has(entry.type) && entry.end - entry.start >= 78 &&
          data.getUint16(entry.start + 24) > 0 && data.getUint16(entry.start + 26) > 0
        : audio.has(entry.type) && entry.end - entry.start >= 28 && data.getUint16(entry.start + 16) > 0)) return false;
    matching.add(id);
    if (regularSamples(data, table, media)) hasSamples = true;
  }
  if (!matching.size) return false;

  const defaults = new Map<number, number>();
  const mvex = find(movie, 'mvex');
  const extension = mvex && children(mvex);
  for (const trex of extension?.filter((box) => box.type === 'trex') ?? []) {
    if (trex.end - trex.start !== 24) return false;
    defaults.set(data.getUint32(trex.start + 4), data.getUint32(trex.start + 16));
  }
  for (const fragment of root.filter((box) => box.type === 'moof')) {
    const items = children(fragment);
    if (!items) return false;
    let previousEnd = fragment.offset;
    for (const track of items.filter((box) => box.type === 'traf')) {
      const traf = children(track);
      const header = traf && find(traf, 'tfhd');
      if (!traf || !header || header.end - header.start < 8) return false;
      const id = data.getUint32(header.start + 4);
      if (!trackIds.has(id)) return false;
      const flags = data.getUint32(header.start) & 0xffffff;
      let cursor = header.start + 8;
      let base = flags & 0x020000 ? fragment.offset : previousEnd;
      if (flags & 1) {
        if (cursor + 8 > header.end) return false;
        base = Number(data.getBigUint64(cursor));
        cursor += 8;
      }
      if (flags & 2) cursor += 4;
      if (flags & 8) cursor += 4;
      let size = defaults.get(id) ?? 0;
      if (flags & 0x10) {
        if (cursor + 4 > header.end) return false;
        size = data.getUint32(cursor);
        cursor += 4;
      }
      if (flags & 0x20) cursor += 4;
      if (cursor !== header.end) return false;
      const end = fragmentRuns(data, traf, base, size, media);
      if (end === undefined) return false;
      if (matching.has(id) && traf.some((box) => box.type === 'trun' && data.getUint32(box.start + 4) > 0)) {
        hasSamples = true;
      }
      previousEnd = end;
    }
  }
  return hasSamples;
}
