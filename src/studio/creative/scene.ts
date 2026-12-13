import { getCardLayout } from './layout.ts';
import { CardError, checkedColour, checkedCrop, type Card, type CardFormat, type Crop } from './types.ts';

export interface RevisionRef {
  readonly id: string;
  readonly revision: number;
}

export interface BrandRevision extends RevisionRef {
  readonly name: string;
  readonly colour: string;
}

export interface ClaimEvidence {
  readonly claim: string;
  readonly source: RevisionRef;
}

export interface BriefRevision extends RevisionRef {
  readonly product: string;
  readonly audience: string;
  readonly use: string;
  readonly destination: string;
  readonly hook: string;
  readonly cta: string;
  readonly disclosure: string;
  readonly claims: readonly ClaimEvidence[];
}

export interface LockedBrief extends BriefRevision {
  readonly brand: BrandRevision;
}

export interface CardSceneEdit {
  format: CardFormat;
  destination?: string;
  hook?: string;
  cta?: string;
  crop?: Crop | null;
}

export interface CardScene {
  readonly brief: LockedBrief;
  readonly source: RevisionRef;
  readonly format: CardFormat;
  readonly destination: string;
  readonly hook: string;
  readonly cta: string;
  readonly crop?: Crop;
}

export interface CardOriginal extends Pick<Card, 'image' | 'mime'> {
  readonly source: RevisionRef;
}

function required(value: string, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new CardError('invalid_brief', field, 'Provide a non-empty value.');
  }
  return value.trim();
}

function revisionRef(value: RevisionRef, field: string): RevisionRef {
  const id = required(value?.id, `${field}.id`);
  if (!Number.isSafeInteger(value.revision) || value.revision < 1) {
    throw new CardError('invalid_brief', `${field}.revision`, 'Provide a positive integer revision.');
  }
  return Object.freeze({ id, revision: value.revision });
}

/** Capture the brand and exact claim sources used by this brief revision. */
export function lockBrief(brief: BriefRevision, brand: BrandRevision): LockedBrief {
  const ref = revisionRef(brief, 'brief');
  const brandRef = revisionRef(brand, 'brand');
  if (!Array.isArray(brief.claims) || typeof brief.disclosure !== 'string') {
    throw new CardError('invalid_brief', 'brief', 'Provide claim evidence references and disclosure text.');
  }

  return Object.freeze({
    ...ref,
    product: required(brief.product, 'product'),
    audience: required(brief.audience, 'audience'),
    use: required(brief.use, 'use'),
    destination: required(brief.destination, 'destination'),
    hook: required(brief.hook, 'hook'),
    cta: required(brief.cta, 'cta'),
    disclosure: brief.disclosure.trim(),
    claims: Object.freeze(brief.claims.map((entry: ClaimEvidence) => Object.freeze({
      claim: required(entry?.claim, 'claims.claim'),
      source: revisionRef(entry.source, 'claims.source'),
    }))),
    brand: Object.freeze({
      ...brandRef,
      name: required(brand.name, 'brand.name'),
      colour: `#${checkedColour(brand.colour)}`,
    }),
  });
}

/** Make a serializable, independently editable variant from an exact brief and source revision. */
export function createCardScene(brief: LockedBrief, source: RevisionRef, edit: CardSceneEdit): CardScene {
  const locked = lockBrief(brief, brief.brand);
  getCardLayout(edit.format);
  return Object.freeze({
    brief: locked,
    source: revisionRef(source, 'source'),
    format: edit.format,
    destination: required(edit.destination ?? locked.destination, 'destination'),
    hook: required(edit.hook ?? locked.hook, 'hook'),
    cta: required(edit.cta ?? locked.cta, 'cta'),
    ...(edit.crop == null ? {} : { crop: Object.freeze(checkedCrop(edit.crop)) }),
  });
}

/** Preserve sibling variants and allow an explicit null to reset the current crop. */
export function reviseCardScene(scene: CardScene, edit: Partial<CardSceneEdit>, source = scene.source): CardScene {
  return createCardScene(scene.brief, source, { ...scene, ...edit });
}
