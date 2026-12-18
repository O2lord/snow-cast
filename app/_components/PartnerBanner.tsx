// The rolling banner of iLead Climate Action's partners, under the hero. Logo files live in public/partners/
// (made by scripts/extract-partner-logos.mjs, or replace them with the organisations' official files).
//
// These are iLead's partners, not Sowcast's own, so the line above the banner says so. Only show an organisation
// here once iLead (and the organisation) have agreed to it.
//
// It is pure CSS, so it is a server component: the logos are listed in two identical groups and the track slides
// left by half its width, then jumps back, which looks endless. It keeps moving when hovered, so the logos can be
// clicked while it slides. Each logo links to the partner's own site. For people who ask their
// device for less motion it stops and the logos sit in a wrapped row (see globals.css).

type Partner = { name: string; file: string; url: string; width: number; height: number; displayHeight: number };

// width and height are the image's own size in pixels (so the browser can reserve space); displayHeight is the
// height shown, tuned so the five logos look about equally big.
const PARTNERS: Partner[] = [
  { name: "Fridays for Future", file: "fridays-for-future.png", url: "https://fridaysforfuture.org", width: 142, height: 133, displayHeight: 56 },
  { name: "CARE", file: "care.png", url: "https://www.care.org", width: 279, height: 103, displayHeight: 44 },
  { name: "350.org", file: "350.png", url: "https://350.org", width: 220, height: 131, displayHeight: 48 },
  { name: "ONE", file: "one.png", url: "https://www.one.org", width: 115, height: 115, displayHeight: 52 },
  { name: "Eleven Eleven Twelve Foundation", file: "eleven-eleven-twelve.png", url: "https://eetfoundation.org", width: 149, height: 86, displayHeight: 56 },
];

// Each group repeats the set so it is wider than any screen; only the first copy is read out by screen readers.
const REPEATS = 3;

function Group({ hidden }: { hidden: boolean }) {
  return (
    <ul className="marquee-group" role="list" aria-hidden={hidden || undefined}>
      {Array.from({ length: REPEATS }).flatMap((_, rep) =>
        PARTNERS.map((p, i) => {
          const decorative = hidden || rep > 0;
          return (
            <li key={`${rep}-${p.name}`} className={i === PARTNERS.length - 1 ? "set-end" : undefined} aria-hidden={decorative || undefined}>
              <a
                href={p.url}
                target="_blank"
                rel="noopener noreferrer"
                tabIndex={decorative ? -1 : undefined}
                aria-label={decorative ? undefined : `${p.name} (opens in a new tab)`}
              >
                {/* A plain img: these are small fixed files, so next/image's resizing would add nothing. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/partners/${p.file}`}
                  alt={decorative ? "" : p.name}
                  width={p.width}
                  height={p.height}
                  loading="eager"
                  decoding="async"
                  style={{ height: p.displayHeight, width: "auto" }}
                />
              </a>
            </li>
          );
        }),
      )}
    </ul>
  );
}

export function PartnerBanner() {
  return (
    <section aria-label="Partners" className="border-y border-line bg-surface">
      <p className="m-0 px-5 pt-7 text-center text-sm font-medium uppercase tracking-widest text-muted">Partners</p>
      <div className="mx-auto w-full max-w-5xl px-5">
        <div className="marquee py-6">
          <div className="marquee-track">
            <Group hidden={false} />
            <Group hidden />
          </div>
        </div>
      </div>
    </section>
  );
}
