import type { PublicEntry, PublicSlots } from './public-slots.ts';

export type PreviewWeatherId = 'sunnyday' | 'raindance' | 'sandstorm' | 'snowscape';
type Source = 'field' | 'mega';
export type PreviewWeather =
  | { status: 'legacy' }
  | { status: 'applied'; candidate: null; source: 'field'; omittedUnrevealedSlots: false }
  | { status: 'applied'; candidate: PreviewWeatherId; source: Source; omittedUnrevealedSlots: boolean }
  | { status: 'suppressed' | 'indeterminate'; candidate: PreviewWeatherId; source: Source; omittedUnrevealedSlots: false };

export type WeatherFactor = 'active' | 'inactive' | 'unrevealed' | 'indeterminate';

export function publicWeatherFactor(entry: PublicEntry | null, assumption?: string): WeatherFactor {
  if (!entry || entry.occupancy === 'fainted' || entry.abilityActivity === 'disabled') return 'inactive';
  const ability = entry.abilityId ?? assumption;
  if (ability) {
    if (ability !== 'cloudnine') return 'inactive';
    return entry.abilityActivity === 'enabled' ? 'active' : 'indeterminate';
  }
  return entry.weatherEvidenceLost ? 'indeterminate' : 'unrevealed';
}

function supported(id: string): id is PreviewWeatherId {
  return id === 'sunnyday' || id === 'raindance' || id === 'sandstorm' || id === 'snowscape';
}

export function resolvePreviewWeather(
  rawWeather: string, megaWeather: 'sunnyday' | 'raindance' | undefined,
  allies: readonly WeatherFactor[], opponent: PublicSlots['slots']['p2'], selected: number, assumption: string,
): PreviewWeather {
  const candidate = megaWeather ?? rawWeather;
  if (!candidate) return { status: 'applied', candidate: null, source: 'field', omittedUnrevealedSlots: false };
  if (!supported(candidate)) return { status: 'legacy' };
  const source = megaWeather ? 'mega' : 'field';
  const foes = opponent.map((entry, index) => publicWeatherFactor(entry, index === selected ? assumption : undefined));
  const factors = [...allies, ...foes];
  if (factors.includes('active')) return { status: 'suppressed', candidate, source, omittedUnrevealedSlots: false };
  if (factors.includes('indeterminate')) return { status: 'indeterminate', candidate, source, omittedUnrevealedSlots: false };
  return { status: 'applied', candidate, source, omittedUnrevealedSlots: foes.some((factor, index) => index !== selected && factor === 'unrevealed') };
}
