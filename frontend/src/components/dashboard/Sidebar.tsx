import { useEffect, useRef } from 'react';
import {
  Home,
  BarChart3,
  FolderOpen,
  User,
  LogOut,
  Landmark,
  PanelLeftClose,
  PanelLeftOpen,
  SlidersHorizontal,
  X,
} from 'lucide-react';

export type NavSection = 'home' | 'analytics' | 'cases' | 'agent' | 'profile';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Home Dashboard', icon: Home },
  { id: 'analytics', label: 'Underwriting Analytics', icon: BarChart3 },
  { id: 'cases', label: 'Case Management', icon: FolderOpen },
  { id: 'agent', label: 'Financial Agent Configuration', icon: SlidersHorizontal },
  { id: 'profile', label: 'My Profile', icon: User },
];

// ---------------------------------------------------------------------------
// Responsive navigation.
//
// Two presentations of the same content, so the markup lives once in
// SidebarContent:
//   lg and up  — a static rail in the page flex row. Collapsible to an
//                icon-only 72px rail; the choice is remembered per browser.
//   below lg   — an off-canvas drawer over a backdrop, opened from the top
//                bar's menu button. Closes on backdrop click, on Escape, and
//                whenever a section is chosen, which is what you want on a
//                phone where the drawer covers the content it navigates to.
// ---------------------------------------------------------------------------

interface SidebarProps {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  onLogout: () => void;
  /** Icon-only rail on large screens. */
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** Off-canvas drawer state on small screens. */
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeSection,
  onNavigate,
  onLogout,
  collapsed,
  onToggleCollapsed,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // Escape closes the drawer, and while it is open the page behind it must not
  // scroll — otherwise the backdrop moves with the content underneath.
  useEffect(() => {
    if (!mobileOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseMobile();
    };
    document.addEventListener('keydown', onKeyDown);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileOpen, onCloseMobile]);

  return (
    <>
      {/* Static rail — large screens only */}
      <aside
        aria-label="Main navigation"
        className={`hidden lg:flex flex-col border-r border-border bg-card flex-shrink-0 transition-[width] duration-200 ${
          collapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        <SidebarContent
          activeSection={activeSection}
          onNavigate={onNavigate}
          onLogout={onLogout}
          collapsed={collapsed}
          onToggleCollapsed={onToggleCollapsed}
        />
      </aside>

      {/* Backdrop — small screens only */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      {/* Off-canvas drawer — small screens only */}
      <aside
        aria-label="Main navigation"
        aria-hidden={!mobileOpen}
        className={`fixed inset-y-0 left-0 z-50 w-72 flex flex-col border-r border-border bg-card shadow-xl transition-transform duration-200 lg:hidden ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <SidebarContent
          activeSection={activeSection}
          onNavigate={(section) => {
            onNavigate(section);
            onCloseMobile();
          }}
          onLogout={onLogout}
          collapsed={false}
          onCloseMobile={onCloseMobile}
          closeButtonRef={closeButtonRef}
          // Links are only reachable by keyboard while the drawer is open.
          tabbable={mobileOpen}
        />
      </aside>
    </>
  );
}

interface SidebarContentProps {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  onLogout: () => void;
  collapsed: boolean;
  onToggleCollapsed?: () => void;
  onCloseMobile?: () => void;
  // useRef<T>(null) widens to T | null under the React 19 types.
  closeButtonRef?: React.RefObject<HTMLButtonElement | null>;
  tabbable?: boolean;
}

function SidebarContent({
  activeSection,
  onNavigate,
  onLogout,
  collapsed,
  onToggleCollapsed,
  onCloseMobile,
  closeButtonRef,
  tabbable = true,
}: SidebarContentProps) {
  const tabIndex = tabbable ? undefined : -1;

  return (
    <>
      {/* Brand */}
      <div
        className={`flex items-center gap-2.5 border-b border-border h-16 flex-shrink-0 ${
          collapsed ? 'justify-center px-2' : 'px-5'
        }`}
      >
        <div className="w-9 h-9 rounded-lg bg-primary flex items-center justify-center flex-shrink-0">
          <Landmark className="w-4 h-4 text-primary-foreground" />
        </div>
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <h1 className="font-display font-bold text-sm text-foreground leading-tight truncate">
              MSME Underwriting Desk
            </h1>
            <p className="text-[11px] text-muted-foreground leading-tight">Credit operations</p>
          </div>
        )}
        {onCloseMobile && (
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onCloseMobile}
            tabIndex={tabIndex}
            aria-label="Close navigation"
            className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-muted transition-colors flex-shrink-0"
          >
            <X className="w-4 h-4 text-muted-foreground" />
          </button>
        )}
      </div>

      {/* Sections */}
      <nav className="flex-1 px-2 py-3 overflow-y-auto">
        <ul className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  tabIndex={tabIndex}
                  aria-current={isActive ? 'page' : undefined}
                  title={collapsed ? item.label : undefined}
                  className={`w-full flex items-center gap-3 rounded-lg text-sm font-medium transition-colors ${
                    collapsed ? 'justify-center px-2 py-2.5' : 'px-3 py-2.5'
                  } ${
                    isActive
                      ? 'bg-primary text-primary-foreground'
                      : 'text-foreground hover:bg-muted'
                  }`}
                >
                  <Icon className="w-4 h-4 flex-shrink-0" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Collapse toggle — large screens only */}
      {onToggleCollapsed && (
        <div className="px-2 pb-1 hidden lg:block">
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
            aria-pressed={collapsed}
            title={collapsed ? 'Expand navigation' : 'Collapse navigation'}
            className={`w-full flex items-center gap-3 rounded-lg text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors ${
              collapsed ? 'justify-center px-2 py-2.5' : 'px-3 py-2.5'
            }`}
          >
            {collapsed ? (
              <PanelLeftOpen className="w-4 h-4 flex-shrink-0" />
            ) : (
              <PanelLeftClose className="w-4 h-4 flex-shrink-0" />
            )}
            {!collapsed && <span className="truncate">Collapse</span>}
          </button>
        </div>
      )}

      {/* Logout — deliberately separated from the four sections */}
      <div className="px-2 py-3 border-t border-border flex-shrink-0">
        <button
          type="button"
          onClick={onLogout}
          tabIndex={tabIndex}
          title={collapsed ? 'Logout' : undefined}
          className={`w-full flex items-center gap-3 rounded-lg text-sm font-medium text-destructive hover:bg-destructive/10 transition-colors ${
            collapsed ? 'justify-center px-2 py-2.5' : 'px-3 py-2.5'
          }`}
        >
          <LogOut className="w-4 h-4 flex-shrink-0" />
          {!collapsed && <span className="truncate">Logout</span>}
        </button>
      </div>
    </>
  );
}
