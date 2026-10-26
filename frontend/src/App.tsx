import { useState } from 'react';
import Dashboard from './pages/Dashboard';
import AgenticUnderwriting from './pages/AgenticUnderwriting';
import { ArrowLeft } from 'lucide-react';

export default function App() {
  const [view, setView] = useState<'dashboard' | 'agentic'>('dashboard');
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);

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
