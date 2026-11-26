import Link from 'next/link'
import { requireMember } from '@/lib/auth'
import { can } from '@/lib/auth/permissions'
import { Credit } from '@/components/credit'
import { LogoutButton } from '@/components/logout-button'
import { NavLink } from '@/components/nav-link'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const member = await requireMember()

  return (
    // The safe-area insets go on this wrapper, which has no padding of its own,
    // so they add to the gutters below instead of replacing them.
    <div className="flex min-h-dvh flex-col safe-pad">
      <header className="sticky top-0 z-30 border-b border-border bg-bg/85 backdrop-blur">
        {/* Too many links for a phone: they scroll inside the bar, never the page. */}
        <nav className="mx-auto flex max-w-5xl items-center gap-1 overflow-x-auto whitespace-nowrap px-4 py-3 [scrollbar-width:none] [&>*]:shrink-0">
          <Link href="/" className="mr-3 flex items-center gap-2 font-semibold">
            <span className="text-xl">🎵</span>
            <span className="hidden sm:inline">Songbook</span>
          </Link>
          <NavLink href="/setlists">Repertorios</NavLink>
          <NavLink href="/library">Librería</NavLink>
          {can(member.role, 'band:manage') ? <NavLink href="/miembros">Miembros</NavLink> : null}
          {can(member.role, 'content:delete') ? <NavLink href="/papelera">Papelera</NavLink> : null}
          <div className="flex-1" />
          <span className="hidden truncate px-2 text-xs text-muted md:inline">
            {member.name} · {member.bandName}
          </span>
          <Link
            href="/ayuda"
            className="rounded-lg px-3 py-2 text-sm text-muted transition hover:text-text"
          >
            Ayuda
          </Link>
          <LogoutButton />
        </nav>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">{children}</main>
      <footer className="mx-auto max-w-5xl px-4 pb-8 pt-10">
        <Credit />
      </footer>
    </div>
  )
}
