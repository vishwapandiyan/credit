import { useState } from 'react';
import Dashboard from './pages/Dashboard';
import AgenticUnderwriting from './pages/AgenticUnderwriting';
import MsmeLandingPage from './pages/MsmeLandingPage';
import DummySignIn from './pages/DummySignIn';
import { ArrowLeft } from 'lucide-react';

// Placeholder front door only — not real authentication. The desk's actual
// access control is the X-Officer-Id/X-Officer-Role headers already sent on
// every API call. This flag just remembers that the visitor clicked through
// the landing + dummy sign-in once this session, so a refresh or an
// in-app navigation doesn't bounce them back to the landing page.
const ENTERED_FLAG = 'msme_desk_entered';

export default function App() {
  const [entered, setEntered] = useState(() => sessionStorage.getItem(ENTERED_FLAG) === 'true');
  const [showSignIn, setShowSignIn] = useState(false);
  const [view, setView] = useState<'dashboard' | 'agentic'>('dashboard');
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);

  const completeSignIn = () => {
    sessionStorage.setItem(ENTERED_FLAG, 'true');
    setEntered(true);
    setShowSignIn(false);
  };

  if (!entered) {
    if (showSignIn) {
      return <DummySignIn onSignedIn={completeSignIn} onBack={() => setShowSignIn(false)} />;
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
        <Dashboard onNavigateToAgentic={navigateToAgentic} />
      ) : activeCaseId ? (
        <>
          {/* Back Button */}
          <button
            onClick={navigateToDashboard}
            className="fixed top-4 left-4 z-50 glass-card px-4 py-2 rounded-full shadow-lg flex items-center gap-2 hover:bg-card/80 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="text-sm font-medium">Back to Dashboard</span>
          </button>
          <AgenticUnderwriting caseId={activeCaseId} onBackToDashboard={navigateToDashboard} />
        </>
      ) : null}
    </div>
  );
}
