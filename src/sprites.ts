export const spriteRevision = 'd7b009d97244ac1454f6ef44ed808ad5b9f8edab';
export const spriteBase = 'https://raw.githubusercontent.com/PokeAPI/sprites/' + spriteRevision + '/';

export type SpriteDirection = 'front' | 'back';
export type SpriteEntry = { formId: string; orientation: SpriteDirection; path: string };
export type SpriteManifest = { revision: string; entries: readonly SpriteEntry[] };

export function spriteKey(formId: string, direction: SpriteDirection) {
  return formId + ':' + direction;
}

export function spriteURL(revision: string, orientation: SpriteDirection, path: string) {
  if (revision !== spriteRevision || typeof path !== 'string') return;
  const prefix = orientation === 'front' ? 'sprites/pokemon/'
    : orientation === 'back' ? 'sprites/pokemon/back/' : undefined;
  if (!prefix || !path.startsWith(prefix)) return;
  const filename = path.slice(prefix.length);
  if (!/^(?:[1-9][0-9]*|666-fancy)\.png$/.test(filename) || /\s/.test(filename)) return;
  return spriteBase + path;
}

export function spriteSelector(manifest: SpriteManifest) {
  const urls = new Map<string, string>();
  const keys = new Set<string>();
  for (const entry of manifest.entries) {
    const key = spriteKey(entry.formId, entry.orientation);
    if (keys.has(key)) {
      urls.delete(key);
      continue;
    }
    keys.add(key);
    const url = spriteURL(manifest.revision, entry.orientation, entry.path);
    if (url && /^[a-z0-9]+$/.test(entry.formId)) urls.set(key, url);
  }

  return (formId: string | null, direction: SpriteDirection): string[] => {
    if (!formId || (direction !== 'front' && direction !== 'back')) return [];
    const front = urls.get(spriteKey(formId, 'front'));
    const back = direction === 'back' ? urls.get(spriteKey(formId, 'back')) : undefined;
    return [back, front].filter(url => url !== undefined);
  };
}
