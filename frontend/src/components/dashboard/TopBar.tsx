import { ShieldCheck, Menu } from 'lucide-react';

interface TopBarProps {
  officerId: string;
  title: string;
  subtitle?: string;
  /** Opens the off-canvas navigation on small screens. */
  onOpenNav: () => void;
  navOpen: boolean;
}

/**
 * Compact top bar. Deliberately carries no notification bell — this desk has
 * no notifications feed, and a badge with nothing behind it would imply
 * unread alerts that do not exist. What is shown instead is real: the officer
 * identity every API request is signed with.
 */
export function TopBar({ officerId, title, subtitle, onOpenNav, navOpen }: TopBarProps) {
  return (
    <header className="h-16 border-b border-border bg-card px-4 sm:px-6 flex items-center justify-between gap-3 flex-shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        {/* Drawer trigger — the static rail replaces this at lg and up */}
        <button
          type="button"
          onClick={onOpenNav}
          aria-label="Open navigation"
          aria-expanded={navOpen}
          className="lg:hidden w-9 h-9 rounded-lg border border-border flex items-center justify-center hover:bg-muted transition-colors flex-shrink-0"
        >
          <Menu className="w-4 h-4 text-foreground" />
        </button>

        <div className="min-w-0">
          <h2 className="font-display font-semibold text-base text-foreground truncate">{title}</h2>
          {subtitle && (
            <p className="text-xs text-muted-foreground truncate hidden sm:block">{subtitle}</p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-3 flex-shrink-0">
        <span
          className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-success/10 border border-success/20 text-success text-xs font-medium"
          title="Actions on this desk are attributed to your officer ID in the audit trail"
        >
          <ShieldCheck className="w-3 h-3" />
          Audited
        </span>

        <div className="flex items-center gap-2.5 md:pl-3 md:border-l md:border-border">
          <div className="text-right hidden sm:block">
            <div className="text-sm font-medium text-foreground leading-tight">{officerId}</div>
            <div className="text-xs text-muted-foreground leading-tight">Credit officer</div>
          </div>
          <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
            <span className="text-sm font-semibold text-primary">
              {officerId.charAt(0).toUpperCase()}
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}
