import Link from "next/link";
import { ProfileMenu } from "./ProfileMenu";

// The app bar: pinned to the top edge, full width, with the profile on the right.
export function AppBar({ username }: { username: string | null }) {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-paper/85 backdrop-blur-md">
      <div className="flex h-16 w-full items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5 font-display text-xl font-bold tracking-tight no-underline">
          <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden="true">
            <circle cx="13" cy="13" r="12" fill="var(--deep)" />
            <circle cx="13" cy="13" r="8" stroke="var(--rain-lit)" strokeWidth="1.6" />
            <circle cx="13" cy="13" r="3.6" fill="var(--heat-lit)" />
          </svg>
          Sowcast
        </Link>
        {username && <ProfileMenu username={username} />}
      </div>
    </header>
  );
}
