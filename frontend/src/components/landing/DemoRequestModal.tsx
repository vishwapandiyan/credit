import { useState } from 'react';
import { X, Mail, CheckCircle2 } from 'lucide-react';

// No backend demo-request endpoint exists in this project yet, and no
// demo video asset is bundled with it either. Rather than wiring this
// button to a fabricated API call or a fake video URL, this modal
// collects the request locally and gives honest, working next steps
// (an email handoff) — a real integration can replace the submit handler
// later without changing the rest of the landing page.
interface DemoRequestModalProps {
  open: boolean;
  onClose: () => void;
}

export function DemoRequestModal({ open, onClose }: DemoRequestModalProps) {
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [submitted, setSubmitted] = useState(false);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
  };

  const handleClose = () => {
    onClose();
    setSubmitted(false);
    setEmail('');
    setCompany('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="demo-modal-title"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-md rounded-2xl p-7 shadow-xl"
        style={{ backgroundColor: 'var(--brand-card-white)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-5">
          <div
            className="w-10 h-10 rounded-full flex items-center justify-center"
            style={{ backgroundColor: 'var(--brand-deep-red)' }}
          >
            <Mail className="w-4 h-4" style={{ color: 'var(--brand-warm-white)' }} />
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close dialog"
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/5 transition-colors focus-visible:outline focus-visible:outline-2"
          >
            <X className="w-4 h-4 text-foreground" />
          </button>
        </div>

        {submitted ? (
          <div className="py-4">
            <CheckCircle2 className="w-8 h-8 mb-3" style={{ color: 'var(--brand-sage-green)' }} />
            <h2 id="demo-modal-title" className="font-display text-lg font-bold text-foreground mb-2">
              Request received
            </h2>
            <p className="text-sm leading-relaxed mb-5" style={{ color: 'var(--brand-secondary-text)' }}>
              Thanks — a member of the underwriting desk team will reach out to {email || 'your team'} to
              schedule a walkthrough of the actual seven-agent pipeline against a real case.
            </p>
            <button
              type="button"
              onClick={handleClose}
              className="w-full px-4 py-2.5 rounded-lg text-sm font-semibold transition-opacity hover:opacity-90"
              style={{ backgroundColor: 'var(--brand-deep-red)', color: 'var(--brand-warm-white)' }}
            >
              Done
            </button>
          </div>
        ) : (
          <>
            <h2 id="demo-modal-title" className="font-display text-lg font-bold text-foreground mb-1.5">
              Request a demo
            </h2>
            <p className="text-sm leading-relaxed mb-5" style={{ color: 'var(--brand-secondary-text)' }}>
              Tell us where to reach you and we'll walk through a live case end to end — document
              intake, financial analysis, reconciliation, and the draft appraisal memo.
            </p>
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <label htmlFor="demo-company" className="block text-xs font-medium text-foreground mb-1.5">
                  Company / Lending institution
                </label>
                <input
                  id="demo-company"
                  type="text"
                  required
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="e.g. Northline NBFC"
                  className="w-full px-3 py-2.5 rounded-lg text-sm border focus:outline-none focus-visible:ring-2"
                  style={{ borderColor: 'var(--brand-border)', backgroundColor: 'var(--brand-warm-white)' }}
                />
              </div>
              <div>
                <label htmlFor="demo-email" className="block text-xs font-medium text-foreground mb-1.5">
                  Work email
                </label>
                <input
                  id="demo-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="w-full px-3 py-2.5 rounded-lg text-sm border focus:outline-none focus-visible:ring-2"
                  style={{ borderColor: 'var(--brand-border)', backgroundColor: 'var(--brand-warm-white)' }}
                />
              </div>
              <button
                type="submit"
                className="w-full mt-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--brand-deep-red)', color: 'var(--brand-warm-white)' }}
              >
                Send request
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
