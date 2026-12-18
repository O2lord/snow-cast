// Farm addresses: /farms/<slug>, where the slug comes from the farm's name ("Kano Farm" -> "kano-farm").
// A farm with no name of its own, or whose slug would clash with another farm's, uses its id instead.
// Plain functions, so the server pages and the browser components agree on the same address.

type Slugged = { id: string; name: string; named: boolean };

function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // drop accents
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** The address segment for one farm, given all of the person's farms (to avoid clashes). */
export function farmSlug(farm: Slugged, all: Slugged[]): string {
  const slug = farm.named ? slugify(farm.name) : "";
  if (slug === "") return farm.id;
  const clash = all.some((f) => f.id !== farm.id && f.named && slugify(f.name) === slug);
  return clash ? farm.id : slug;
}

export function farmHref(farm: Slugged, all: Slugged[]): string {
  return `/farms/${encodeURIComponent(farmSlug(farm, all))}`;
}

/** Finds the farm an address points to: by slug first, then by id (old links, and right after a rename). */
export function findFarm<T extends Slugged>(segment: string, all: T[]): { farm: T; canonical: boolean } | null {
  const bySlug = all.find((f) => farmSlug(f, all) === segment);
  if (bySlug) return { farm: bySlug, canonical: true };
  const byId = all.find((f) => f.id === segment);
  return byId ? { farm: byId, canonical: farmSlug(byId, all) === segment } : null;
}
