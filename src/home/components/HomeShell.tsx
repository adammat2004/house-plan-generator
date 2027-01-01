"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Menu, MenuItem } from "@/components/ui/controls";
import { BRAND, Logo } from "@/components/brand";
import { CloseIcon, PlusIcon, SearchIcon } from "@/components/ui/icons";
import { refreshLibrary } from "../library";
import { initials, useProfileName } from "../profile";
import { homeUi, newProjectHref, useHomeUi } from "../ui";

const NAV = [
  { href: "/projects", label: "My houses" },
  { href: "/house-plans", label: "House plans" },
  { href: "/templates", label: "Templates" },
  { href: "/help", label: "Help" },
] as const;

/** The header and notices shared by every home page. */
export function HomeShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  // The library lives in IndexedDB; reload it on arrival and when returning to the tab.
  useEffect(() => {
    void refreshLibrary();
    const onVisible = () => document.visibilityState === "visible" && void refreshLibrary();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  return (
    <div className={`home-shell${pathname === "/" ? " is-home" : ""}`}>
      <a href="#content" className="skip-link">
        Skip to content
      </a>
      <div className="home-main">
        {/* The new-project and drawing pages have their own way out instead. */}
        {!pathname.startsWith("/new") && !pathname.startsWith("/draw") && <HomeHeader />}
        <main id="content" className="home-content" tabIndex={-1}>
          {children}
        </main>
      </div>
      <HomeNotice />
    </div>
  );
}

function ProfileMenu() {
  const router = useRouter();
  const name = useProfileName();
  return (
    <Menu
      label="Profile"
      align="right"
      className="home-profile"
      summary={
        <span className="home-profile-chip">
          <span className="avatar" aria-hidden>
            {initials(name) || <Logo size={16} />}
          </span>
        </span>
      }
    >
      <MenuItem onSelect={() => router.push("/settings")}>{name ? "Profile and settings" : "Add your name…"}</MenuItem>
      <MenuItem onSelect={() => router.push("/help")}>Help</MenuItem>
    </Menu>
  );
}

/** Over every page: the app's name, where else to go, and a new project. */
function HomeHeader() {
  const pathname = usePathname();
  return (
    <header className="home-header">
      <Link href="/" className="home-brand" aria-label={`${BRAND.name} home`}>
        <Logo withName />
      </Link>
      <nav className="home-nav" aria-label="Main">
        {NAV.map(({ href, label }) => {
          const active = pathname.startsWith(href);
          return (
            <Link key={href} href={href} className={active ? "is-active" : undefined} aria-current={active ? "page" : undefined}>
              {label}
            </Link>
          );
        })}
      </nav>
      <div className="home-header-end">
        <ProfileMenu />
        <Link href={newProjectHref()} className="btn btn-primary btn-md" data-testid="new-project">
          <PlusIcon width={18} height={18} />
          <span>New project</span>
        </Link>
      </div>
    </header>
  );
}

/** Finds one of your houses by name; it filters the list it stands over. */
export function ProjectSearch() {
  const query = useHomeUi((s) => s.query);
  return (
    <div className="home-search">
      <SearchIcon width={18} height={18} />
      <input
        type="search"
        placeholder="Search your houses…"
        aria-label="Search your houses"
        value={query}
        data-testid="project-search"
        onChange={(e) => homeUi.setState({ query: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Escape") homeUi.setState({ query: "" });
        }}
      />
    </div>
  );
}

function HomeNotice() {
  const notice = useHomeUi((s) => s.notice);
  if (!notice) return null;
  return (
    <div className={`home-notice home-notice-${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"} data-testid="home-notice">
      <span>{notice.message}</span>
      <button type="button" aria-label="Dismiss" onClick={() => homeUi.setState({ notice: null })}>
        <CloseIcon width={16} height={16} />
      </button>
    </div>
  );
}
