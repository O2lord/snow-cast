"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { HomeIcon, MapIcon, PlugIcon, ShieldIcon, SignOutIcon, SproutIcon, UserIcon } from "./icons";
import { navItem, tabItem } from "./ui";

type NavItem = { href: string; label: string; short: string; icon: ReactNode; exact?: boolean; adminOnly?: boolean };

// The app's pages. Add a page here and it shows up in the sidebar and in the phone tab bar.
// adminOnly items show only for people listed in ADMIN_OWNER_IDS (the page itself checks again on the server).
const NAV: NavItem[] = [
  { href: "/dashboard", label: "Overview", short: "Home", icon: <HomeIcon size={20} />, exact: true },
  { href: "/farms", label: "Farms", short: "Farms", icon: <SproutIcon size={20} /> },
  { href: "/impact", label: "Weather risk map", short: "Risk", icon: <MapIcon size={20} /> },
  { href: "/connect", label: "Connect AI", short: "Connect", icon: <PlugIcon size={20} /> },
  { href: "/profile", label: "Profile", short: "Profile", icon: <UserIcon size={20} /> },
  { href: "/admin", label: "Admin", short: "Admin", icon: <ShieldIcon size={20} />, adminOnly: true },
];

function visibleItems(isAdmin: boolean): NavItem[] {
  return NAV.filter((item) => !item.adminOnly || isAdmin);
}

function isActive(pathname: string, item: NavItem): boolean {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
}

// Wide screens: a navigation column on the left, pinned under the app bar.
export function Sidebar({ isAdmin = false }: { isAdmin?: boolean }) {
  const pathname = usePathname();
  return (
    <aside className="hidden w-60 shrink-0 border-r border-line lg:block" aria-label="Main">
      <nav className="sticky top-16 flex h-[calc(100vh-4rem)] flex-col justify-between gap-6 px-3 py-5">
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {visibleItems(isAdmin).map((item) => {
            const active = isActive(pathname, item);
            return (
              <li key={item.href}>
                <Link href={item.href} className={navItem} aria-current={active ? "page" : undefined}>
                  {item.icon}
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
        <form action="/api/auth/logout?next=/dashboard" method="post">
          <button type="submit" className={navItem}>
            <SignOutIcon size={20} />
            Sign out
          </button>
        </form>
      </nav>
    </aside>
  );
}

// Phones: the same pages as a tab bar along the bottom edge, where a thumb can reach them.
export function BottomNav({ isAdmin = false }: { isAdmin?: boolean }) {
  const pathname = usePathname();
  const items = visibleItems(isAdmin);
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
      aria-label="Main"
    >
      <ul className="m-0 grid list-none p-0" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((item) => {
          const active = isActive(pathname, item);
          return (
            <li key={item.href}>
              <Link href={item.href} className={tabItem} aria-current={active ? "page" : undefined}>
                {item.icon}
                <span>{item.short}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
