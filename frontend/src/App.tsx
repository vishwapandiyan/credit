import { useState, useEffect } from 'react';
import Dashboard from './pages/Dashboard';
import AgenticUnderwriting from './pages/AgenticUnderwriting';
import MsmeLandingPage from './pages/MsmeLandingPage';
import OfficerSignIn from './pages/OfficerSignIn';
import CopilotWidget from './components/copilot/CopilotWidget';
import { useCopilotContextStore } from './store/useCopilotContextStore';

// Remembers that this session got through sign-in, so a refresh or an in-app
// navigation doesn't bounce the officer back to the landing page. It is not
// the access control: that is the bearer token issued by /desk/login (or the
// officer headers in development), which lib/deskAuth attaches to every call.
const ENTERED_FLAG = 'msme_desk_entered';

export default function App() {
  const [entered, setEntered] = useState(() => sessionStorage.getItem(ENTERED_FLAG) === 'true');
  const [showSignIn, setShowSignIn] = useState(false);
  const [view, setView] = useState<'dashboard' | 'agentic'>('dashboard');
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);
  const setCopilotCase = useCopilotContextStore((s) => s.setActiveCase);
  const setCopilotPage = useCopilotContextStore((s) => s.setActivePage);

  // Keep the copilot's cross-page context in sync with navigation so the
  // floating widget (mounted once, below) always knows the active
  // borrower/application and which page the officer is on, without the
  // page components needing to know the copilot exists. Hooks must run
  // unconditionally on every render, so this stays above the `!entered`
  // early return below.
  useEffect(() => {
    if (!entered) return;
    if (view === 'agentic' && activeCaseId) {
      setCopilotCase(activeCaseId);
      setCopilotPage('case_overview');
    } else {
      setCopilotCase(null);
      setCopilotPage('dashboard');
    }
  }, [entered, view, activeCaseId, setCopilotCase, setCopilotPage]);

  const completeSignIn = () => {
    sessionStorage.setItem(ENTERED_FLAG, 'true');
    setEntered(true);
    setShowSignIn(false);
  };

  const handleLogout = () => {
    sessionStorage.removeItem(ENTERED_FLAG);
    sessionStorage.removeItem('desk_token');
    setEntered(false);
    setShowSignIn(false);
    setView('dashboard');
    setActiveCaseId(null);
  };

  if (!entered) {
    if (showSignIn) {
      return <OfficerSignIn onSignedIn={completeSignIn} onBack={() => setShowSignIn(false)} />;
    }
    return <MsmeLandingPage onEnter={() => setShowSignIn(true)} />;
  }

  const navigateToAgentic = (caseId: string) => {
    setActiveCaseId(caseId);
    setView('agentic');
  };

  const navigateToDashboard = () => {
    setView('dashboard');
    setActiveCaseId(null);
  };

  return (
    <div className="min-h-screen">
      {view === 'dashboard' ? (
        <Dashboard onNavigateToAgentic={navigateToAgentic} onLogout={handleLogout} />
      ) : activeCaseId ? (
        // The case page owns its own back control in its header. A second
        // fixed-position button was previously rendered here at top-left,
        // which sat on top of that header and clipped the page title.
        <AgenticUnderwriting caseId={activeCaseId} onBackToDashboard={navigateToDashboard} />
      ) : null}
      {/* Persistent floating copilot — mounted once here so it survives
          navigation between Dashboard and the case detail view, and never
          unmounts (so an in-flight request keeps running) when the officer
          minimizes or switches pages. */}
      <CopilotWidget />
    </div>
  );
}
