import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { spriteSelector, type SpriteDirection, type SpriteManifest } from './sprites.ts';

declare const __SPRITE_MANIFEST__: SpriteManifest | null;
const selectSprites = __SPRITE_MANIFEST__ ? spriteSelector(__SPRITE_MANIFEST__) : () => [];

function ImageAttempt({ url, onFailure }: { url: string; onFailure: () => void }) {
  const element = useRef<HTMLImageElement>(null);
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const image = element.current!;
    let pending = true;
    const deadline = performance.now() + 3000;
    const timer = window.setTimeout(fail, 3000);

    function finish() {
      pending = false;
      window.clearTimeout(timer);
    }

    function fail() {
      if (!pending) return;
      finish();
      onFailure();
    }

    async function loaded() {
      try {
        await image.decode();
      } catch {
        fail();
        return;
      }
      if (!pending) return;
      if (performance.now() >= deadline) {
        fail();
        return;
      }
      finish();
      setReady(true);
    }

    image.addEventListener('load', loaded, { once: true });
    image.addEventListener('error', fail, { once: true });
    image.src = url;
    return () => {
      finish();
      image.removeEventListener('load', loaded);
      image.removeEventListener('error', fail);
      image.removeAttribute('src');
    };
  }, [url, onFailure]);

  return <img ref={element} className="sprite-image" alt="" referrerPolicy="no-referrer" data-ready={ready} />;
}

function Portrait({ urls, lazy, fallback }: { urls: string[]; lazy: boolean; fallback: ReactNode }) {
  const target = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(!lazy);
  const [index, setIndex] = useState(0);
  const [failAttempt] = useState(() => () => setIndex(previous => previous + 1));
  const url = urls[index];

  useLayoutEffect(() => {
    if (!lazy || !url || visible || typeof IntersectionObserver === 'undefined') return;
    let current = true;
    const observer = new IntersectionObserver(entries => {
      if (current && entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        setVisible(true);
      }
    });
    observer.observe(target.current!);
    return () => {
      current = false;
      observer.disconnect();
    };
  }, [lazy, url, visible]);

  return (
    <span className="sprite-portrait" ref={target}>
      {fallback}
      {visible && url && <ImageAttempt key={url} url={url} onFailure={failAttempt} />}
    </span>
  );
}

export function SpriteImage({ formId, direction = 'front', name, lazy = false, fallback }: {
  formId: string | null;
  direction?: SpriteDirection;
  name: string;
  lazy?: boolean;
  fallback?: ReactNode;
}) {
  const urls = selectSprites(formId, direction);
  return (
    <Portrait key={JSON.stringify([formId, direction, urls])} urls={urls} lazy={lazy}
      fallback={fallback ?? <span className="sprite-initial" aria-hidden="true">{name.trim().slice(0, 1) || '·'}</span>} />
  );
}
