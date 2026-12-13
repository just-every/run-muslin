import { isMp3, isWave } from './audio.ts';
import { isCaption } from './captions.ts';
import { LibraryError } from './input.ts';
import { isJpeg } from './jpeg.ts';
import { isMp4 } from './mp4.ts';
import { isOggAudio } from './ogg.ts';
import { isPng } from './png.ts';
import { isWebm } from './webm.ts';

type Validator = (bytes: Uint8Array<ArrayBuffer>) => boolean | Promise<boolean>;

const validators = new Map<string, Validator>([
  ['image/png', isPng],
  ['image/jpeg', isJpeg],
  ['video/mp4', (bytes) => isMp4(bytes, 'video')],
  ['video/webm', (bytes) => isWebm(bytes, 'video')],
  ['audio/mp4', (bytes) => isMp4(bytes, 'audio')],
  ['audio/webm', (bytes) => isWebm(bytes, 'audio')],
  ['audio/mpeg', isMp3],
  ['audio/wav', isWave],
  ['audio/wave', isWave],
  ['audio/x-wav', isWave],
  ['audio/ogg', isOggAudio],
  ['text/vtt', (bytes) => isCaption(bytes, 'vtt')],
  ['text/srt', (bytes) => isCaption(bytes, 'srt')],
  ['application/x-subrip', (bytes) => isCaption(bytes, 'srt')],
]);

export async function validateMedia(mime: string, bytes: Uint8Array<ArrayBuffer>, name: string): Promise<void> {
  const validate = validators.get(mime);
  if (!validate) throw new LibraryError('unsupported_media_type', 'Unsupported original media type', 'mime', name);
  if (!await validate(bytes)) {
    throw new LibraryError('invalid_media', `Invalid or mismatched ${mime} content`, 'bytesBase64', name);
  }
}
