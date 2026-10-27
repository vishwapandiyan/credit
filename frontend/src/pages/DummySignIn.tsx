import { useState } from 'react';
import { Gavel, ArrowRight, ArrowLeft } from 'lucide-react';

// This is a placeholder sign-in screen, not a real authentication flow.
// The desk itself is already gated by the X-Officer-Id / X-Officer-Role
// headers sent on every API call (see msme/store.py's officer_actor), so
// this screen exists only to give the product a front door — it accepts
// any input and does not call a login endpoint.
export default function DummySignIn({ onSignedIn, onBack }: { onSignedIn: () => void; onBack: () => void }) {
  const [officerId, setOfficerId] = useState('officer-1');
  const [password, setPassword] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSignedIn();
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background via-primary-light/30 to-secondary-light/20 px-6">
      <div className="w-full max-w-sm">
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-6"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back
        </button>

        <div className="glass-card rounded-2xl border border-border/60 p-8 shadow-lg">
          <div className="w-11 h-11 rounded-xl bg-primary flex items-center justify-center mb-5">
            <Gavel className="w-5 h-5 text-primary-foreground" />
          </div>
          <h1 className="font-display text-xl font-bold text-foreground mb-1">Sign in to the desk</h1>
          <p className="text-sm text-muted-foreground mb-6">
            Internal access for credit officers.
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Officer ID</label>
              <input
                type="text"
                value={officerId}
                onChange={(e) => setOfficerId(e.target.value)}
                placeholder="officer-1"
                className="w-full px-3 py-2.5 rounded-lg bg-background border border-border focus:outline-none focus:ring-2 focus:ring-primary/50 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2.5 rounded-lg bg-background border border-border focus:outline-none focus:ring-2 focus:ring-primary/50 text-sm"
              />
            </div>

            <button
              type="submit"
              className="w-full px-4 py-2.5 rounded-lg bg-primary text-primary-foreground font-medium text-sm hover:bg-primary/90 transition-colors flex items-center justify-center gap-2"
            >
              Sign in
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <p className="text-xs text-muted-foreground mt-5 text-center">
            Demo build — any officer ID and password will do.
          </p>
        </div>
      </div>
    </div>
  );
}
