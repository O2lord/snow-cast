import Link from "next/link";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth/current-user";
import { ImpactStats } from "./_components/ImpactStats";
import { LocalForecast } from "./_components/LocalForecast";
import { NigeriaBackdrop } from "./_components/NigeriaBackdrop";
import { InteractiveNigeriaMap } from "./_components/InteractiveNigeriaMap";
import { PartnerBanner } from "./_components/PartnerBanner";
import { PartnerButton } from "./_components/PartnerDialog";

const CROPS = ["Maize", "Rice", "Sorghum", "Millet", "Cassava", "Yam", "Groundnut", "Tomato"];

// The main button depends on who is looking: signed-out visitors are asked to sign in, and signed-in people go to
// their dashboard. It reads the session, so it streams in after the rest of the page.
// Reading the session can need the database. If that cannot be reached, the public page still works and shows
// "Sign in" (a signed-in person is sent on to the dashboard from there). Only network failures are caught here;
// anything else, including Next.js's own signals while rendering, is rethrown.
function isNetworkFailure(e: unknown): boolean {
  return e instanceof Error && (e.name === "TimeoutError" || (e instanceof TypeError && e.message === "fetch failed"));
}

async function PrimaryAction() {
  let user: Awaited<ReturnType<typeof getCurrentUser>> = null;
  try {
    user = await getCurrentUser();
  } catch (e) {
    if (!isNetworkFailure(e)) throw e;
    console.error("[home] could not read the session, showing Sign in:", e instanceof Error ? e.message : "unknown error");
  }
  return user ? (
    <Link href="/dashboard" className="btn btn-primary">
      Open Dashboard
    </Link>
  ) : (
    <Link href="/signin?next=/dashboard" className="btn btn-primary">
      Sign in
    </Link>
  );
}

const GAP_GENERIC = [
  "Gives weather for a city or region, not for your field.",
  "Tells you what the weather will be, and leaves you to work out what it means for your crop.",
  "Does not know what you planted or when.",
];

const GAP_SOWCAST = [
  "A 7-day forecast for the location of your farm, fetched fresh each time you ask.",
  "Says what the weather means for what you planted, like when to water or when to harvest before rain.",
  "Works out each crop's stage from the date you planted it.",
];

const WHO = [
  {
    title: "Smallholder farmers",
    body: "Get a forecast for your own farm and plain advice on what to plant now and what each crop needs next, in the chat app you already use.",
  },
  {
    title: "Women farmers",
    body: "Advice depends on your crop, your place and your planting date, not on how much land you have or what equipment you own. Local languages and SMS or phone-call options are planned, not built yet.",
  },
  {
    title: "Extension agents",
    body: "Keep a farm for each place you visit and check its forecast and crop stage before you go.",
  },
  {
    title: "NGOs and partners",
    body: "Run a pilot with your farmers. Coverage numbers across all farms are planned for a later phase, and individual farm locations are not published.",
  },
];

const FAQ = [
  {
    q: "How accurate is the forecast?",
    a: "Forecasts come from Open-Meteo's weather models for the coordinates of your farm. They are model forecasts, not readings from a station on your land, so rain can still fall a few kilometres away from where it was expected. The further ahead the day, the less sure it is.",
  },
  {
    q: "Who checked the crop advice?",
    a: "Planting windows and crop stages come from calendars for eight crops, by agro-ecological zone. They are drafts that an agronomist still needs to review, so check the timings before you rely on them for a whole season.",
  },
  {
    q: "Which languages does it speak?",
    a: "English today. Local languages are planned but not built yet.",
  },
  {
    q: "What does it cost?",
    a: "There is no charge to use Sowcast in this pilot.",
  },
  {
    q: "What happens to my farm's location?",
    a: "We store your farm's coordinates, the crops you record and your sign-in details (a Discord ID or an email address). The data sits in a server-side database that the public website cannot read directly, and we do not publish individual farm locations. You can delete a farm and its crops yourself, on this website or with /deletefarm in Discord.",
  },
  {
    q: "How do I join?",
    a: "Sign in with Discord or your email, add your farm and what you planted, and you are set. In Discord, /register does the same. You can also connect Sowcast to Claude or ChatGPT from the Connect page.",
  },
];

export default function Home() {
  // Where partner messages can also be sent. Set CONTACT_EMAIL to show it; without it the form is the only route.
  const contactEmail = process.env.CONTACT_EMAIL?.trim() || null;

  return (
    <div className="flex flex-1 flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-5">
        <span className="font-display text-xl font-bold tracking-tight">Sowcast</span>
        <nav aria-label="Sections" className="hidden items-center gap-5 text-sm font-medium text-muted lg:flex">
          <a href="#how" className="no-underline hover:text-ink">
            How it works
          </a>
          <a href="#difference" className="no-underline hover:text-ink">
            Difference
          </a>
          <a href="#who" className="no-underline hover:text-ink">
            Who it helps
          </a>
          <a href="#faq" className="no-underline hover:text-ink">
            FAQ
          </a>
        </nav>
        <div className="flex items-center gap-2">
          <PartnerButton contactEmail={contactEmail} className="btn hidden sm:inline-flex">
            Partner with us
          </PartnerButton>
          <Link href="/connect" className="btn hidden md:inline-flex">
            Connect your chat app
          </Link>
          <Suspense fallback={<span className="btn btn-primary invisible" aria-hidden="true">Open Dashboard</span>}>
            <PrimaryAction />
          </Suspense>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero: the forecast is the first thing a farmer wants, so the page opens with one. A faint outline of
            Nigeria sits behind it, the way ClimatrixAI puts a globe behind its headline. Decoration only. */}
        <div className="relative isolate overflow-hidden">
        <NigeriaBackdrop />
        <section className="mx-auto grid w-full max-w-5xl gap-10 px-5 pb-16 pt-8 md:grid-cols-[1.1fr_1fr] md:items-center md:pt-14">
          <div className="flex flex-col gap-6">
            <h1 className="m-0 text-4xl font-bold leading-[1.08] sm:text-5xl">
              Know when the rain is coming before you plant, spray or weed.
            </h1>
            <p className="m-0 max-w-[34rem] text-lg text-muted">
              Sowcast gives farmers in Nigeria a 7-day forecast for their own farm, tells them what to plant now, and reminds them what each
              crop needs from planting to harvest.
            </p>
            <div className="flex flex-wrap gap-3">
              <a href="#how" className="btn">
                How it works
              </a>
              <PartnerButton contactEmail={contactEmail}>Partner with us</PartnerButton>
            </div>
          </div>

          {/* The visitor's own 7-day forecast; the browser asks for their location when the page opens. */}
          <LocalForecast />
        </section>
        </div>

        <PartnerBanner />

        <ImpactStats className="mx-auto w-full max-w-5xl px-5 pt-12" />

        <section id="difference" className="mx-auto w-full max-w-5xl px-5 py-16">
          <div className="flex flex-col gap-3">
            <h2 className="m-0 text-3xl font-semibold">The resolution gap</h2>
            <p className="m-0 max-w-[40rem] text-muted">
              A national or city forecast is made for a large area. A farm is a small piece of ground, and what a farmer needs is not the
              weather but what to do about it.
            </p>
          </div>
          <div className="mt-8 grid gap-5 md:grid-cols-2">
            <div className="panel flex flex-col gap-4 p-6">
              <h3 className="m-0 text-lg font-semibold text-muted">A generic forecast</h3>
              <ul className="m-0 flex list-none flex-col gap-3 p-0 text-muted">
                {GAP_GENERIC.map((t) => (
                  <li key={t} className="flex gap-3">
                    <span aria-hidden="true" className="mt-0.5 text-gold">
                      &times;
                    </span>
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="panel flex flex-col gap-4 border-rain p-6">
              <h3 className="m-0 text-lg font-semibold text-rain">Sowcast</h3>
              <ul className="m-0 flex list-none flex-col gap-3 p-0">
                {GAP_SOWCAST.map((t) => (
                  <li key={t} className="flex gap-3">
                    <span aria-hidden="true" className="mt-0.5 font-bold text-rain">
                      &#10003;
                    </span>
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <p className="mb-0 mt-5 text-sm text-muted">Sowcast is still a forecast: weather models can be wrong, and the advice is a guide, not a promise.</p>
        </section>

        <section id="how" className="border-y border-line bg-surface">
          <div className="mx-auto grid w-full max-w-5xl gap-10 px-5 py-16 md:grid-cols-3">
            <div className="flex flex-col gap-2">
              <h2 className="m-0 text-xl font-semibold">Weather for your farm</h2>
              <p className="m-0 text-muted">
                Tell Sowcast your town and get rain, heat and dry-spell warnings in plain words, like when to water and when to wait.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <h2 className="m-0 text-xl font-semibold">What to plant now</h2>
              <p className="m-0 text-muted">
                Planting windows are matched to your agro-ecological zone, so you hear about maize in Kano and cassava in Ogun for the right
                months.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <h2 className="m-0 text-xl font-semibold">Reminders to harvest</h2>
              <p className="m-0 text-muted">
                Record what you planted and the date. Sowcast tells you the stage each crop is at and when to expect harvest.
              </p>
            </div>
          </div>
        </section>

        <section className="mx-auto grid w-full max-w-5xl gap-10 px-5 py-16 md:grid-cols-2 md:items-center">
          <div className="flex flex-col gap-4">
            <h2 className="m-0 text-3xl font-semibold">Eight crops, with calendars by zone</h2>
            <p className="m-0 max-w-[34rem] text-muted">
              Advice comes from crop calendars and weather rules, not from a chatbot&apos;s memory. Crop timings should be checked by an
              agronomist before you rely on them for a whole season.
            </p>
            <ul className="m-0 flex list-none flex-wrap content-start gap-2 p-0">
              {CROPS.map((c) => (
                <li key={c} className="rounded-full border border-line bg-surface px-4 py-1.5 text-sm font-medium">
                  {c}
                </li>
              ))}
            </ul>
            <p className="m-0 max-w-[34rem] text-sm text-muted">
              Sowcast covers Nigeria in three zones, drawn here as bands of latitude. Real zone boundaries are more irregular, so the map is a
              first approximation that we plan to replace with proper zone data.
            </p>
          </div>
          <InteractiveNigeriaMap />
        </section>

        <section className="border-t border-line bg-surface">
          <div className="mx-auto grid w-full max-w-5xl gap-10 px-5 py-16 md:grid-cols-2">
            <div className="flex flex-col gap-4">
              <h2 className="m-0 text-3xl font-semibold">Use it where you already chat</h2>
              <p className="m-0 max-w-[34rem] text-muted">
                One account, four places. Your farms and crops are the same on this website, in Discord, in Claude and in ChatGPT.
              </p>
            </div>
            <dl className="m-0 flex flex-col gap-5">
              <div>
                <dt className="font-semibold">This website</dt>
                <dd className="m-0 text-muted">
                  Sign in with Discord or your email to see each farm&apos;s forecast and crop advice, and to add, change or delete farms and crops.
                </dd>
              </div>
              <div>
                <dt className="font-semibold">Discord</dt>
                <dd className="m-0 text-muted">
                  Use <span className="cmd">/register</span>, <span className="cmd">/plant</span>, <span className="cmd">/forecast</span>,{" "}
                  <span className="cmd">/mycrops</span> and <span className="cmd">/farms</span>. Fix mistakes with <span className="cmd">/editfarm</span>,{" "}
                  <span className="cmd">/editcrop</span>, <span className="cmd">/deletefarm</span> and <span className="cmd">/deletecrop</span>.
                </dd>
              </div>
              <div>
                <dt className="font-semibold">Claude and ChatGPT</dt>
                <dd className="m-0 text-muted">
                  Sign in with Discord or your email, make a token, and add Sowcast as a connector. Then ask, &ldquo;I&apos;m in Kano, what should I plant?&rdquo;
                </dd>
              </div>
              <div>
                <Link href="/connect" className="btn btn-primary">
                  Make a connector token
                </Link>
              </div>
            </dl>
          </div>
        </section>

        <section id="who" className="mx-auto w-full max-w-5xl px-5 py-16">
          <h2 className="m-0 text-3xl font-semibold">Who it helps</h2>
          <div className="mt-8 grid gap-5 sm:grid-cols-2">
            {WHO.map((w) => (
              <div key={w.title} className="panel flex flex-col gap-2 p-6">
                <h3 className="m-0 text-lg font-semibold">{w.title}</h3>
                <p className="m-0 text-muted">{w.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="faq" className="border-y border-line bg-surface">
          <div className="mx-auto w-full max-w-3xl px-5 py-16">
            <h2 className="m-0 text-3xl font-semibold">Questions, answered plainly</h2>
            <div className="mt-8 flex flex-col divide-y divide-line border-y border-line">
              {FAQ.map((item) => (
                <details key={item.q} className="group py-1">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 py-2 font-semibold [&::-webkit-details-marker]:hidden">
                    {item.q}
                    <span aria-hidden="true" className="text-xl text-muted transition-transform group-open:rotate-45">
                      +
                    </span>
                  </summary>
                  <p className="m-0 pb-4 pr-8 text-muted">{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="mx-auto w-full max-w-5xl px-5 py-8 text-sm text-muted">
        Built for iLead Climate Action. Forecasts from Open-Meteo. Partner logos belong to their organisations.{" "}
        <Link href="/impact">Weather risk by LGA</Link>
      </footer>
    </div>
  );
}
