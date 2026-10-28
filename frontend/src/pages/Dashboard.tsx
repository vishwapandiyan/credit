import { useCallback, useEffect, useRef, useState } from 'react';
import { Sidebar, type NavSection } from '../components/dashboard/Sidebar';
import { TopBar } from '../components/dashboard/TopBar';
import { HomeDashboard } from '../components/dashboard/HomeDashboard';
import { AnalyticsDashboard } from '../components/dashboard/AnalyticsDashboard';
import { CaseManagement } from '../components/dashboard/CaseManagement';
import { ProfileSection } from '../components/dashboard/ProfileSection';
import { AgentConfiguration } from '../components/dashboard/AgentConfiguration';
import { currentOfficerId } from '../components/dashboard/deskApi';

// ---------------------------------------------------------------------------
// Officer desk shell: responsive navigation + compact top bar, with the four
// operational sections swapped in the content area. Opening a case hands off
// to AgenticUnderwriting via onNavigateToAgentic (owned by App.tsx), so the
// case workflow itself is untouched by this layout.
// ---------------------------------------------------------------------------

const SECTION_META: Record<NavSection, { title: string; subtitle: string }> = {
  home: { title: 'Home dashboard', subtitle: 'Overview of your underwriting operations' },
  analytics: { title: 'Underwriting analytics', subtitle: 'Processing times, reliability and workload' },
  cases: { title: 'Case management', subtitle: 'Search, filter and act on applications' },
  agent: {
    title: 'Financial agent configuration',
    subtitle: 'The thresholds every agent judges a case against',
  },
  profile: { title: 'My profile', subtitle: 'Account and session details' },
};

const COLLAPSED_KEY = 'msme_desk_nav_collapsed';

interface DashboardProps {
  onNavigateToAgentic: (caseId: string) => void;
  onLogout: () => void;
}

export default function Dashboard({ onNavigateToAgentic, onLogout }: DashboardProps) {
  const [section, setSection] = useState<NavSection>('home');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Read the saved rail preference during the initial render rather than in an
  // effect, so the sidebar never renders at the wrong width and snap back.
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem(COLLAPSED_KEY) === 'true',
  );

  const mainRef = useRef<HTMLElement>(null);
  const meta = SECTION_META[section];
  // Resolved once per render from the session token, so the bar and profile
  // name the same officer the backend attributes actions to.
  const officerId = currentOfficerId();

  const toggleCollapsed = useCallback(() => {
    setCollapsed((previous) => {
      const next = !previous;
      localStorage.setItem(COLLAPSED_KEY, String(next));
      return next;
    });
  }, []);

  // All four sections share one scroll container, so reset to the top on
  // change — otherwise arriving at Home inherits Case Management's offset.
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [section]);

  return (
    <div
      className="flex h-screen overflow-hidden"
      style={{ background: 'var(--brand-warm-white)' }}
    >
      <Sidebar
        activeSection={section}
        onNavigate={setSection}
        onLogout={onLogout}
        collapsed={collapsed}
        onToggleCollapsed={toggleCollapsed}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          officerId={officerId}
          title={meta.title}
          subtitle={meta.subtitle}
          onOpenNav={() => setMobileNavOpen(true)}
          navOpen={mobileNavOpen}
        />

        {/* desk-field gives the content area a faint warm pool so the panels
            read as sitting on a surface rather than being drawn onto a flat
            fill of the same colour. */}
        <main ref={mainRef} className="flex-1 overflow-y-auto desk-field">
          {section === 'home' && <HomeDashboard onOpenCase={onNavigateToAgentic} />}
          {section === 'analytics' && <AnalyticsDashboard />}
          {section === 'cases' && <CaseManagement onOpenCase={onNavigateToAgentic} />}
          {/* The policy console is a two-column working surface, so it takes
              the full content width rather than the narrow reading measure the
              profile page uses. Capped so the impact panel does not drift
              away from the controls on an ultrawide display. */}
          {section === 'agent' && (
            <div className="px-5 py-4 max-w-[1600px]">
              <AgentConfiguration />
            </div>
          )}
          {section === 'profile' && <ProfileSection officerId={officerId} onLogout={onLogout} />}
        </main>
      </div>
    </div>
  );
}
