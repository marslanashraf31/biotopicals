import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, KeyRound, Loader2, Lock } from 'lucide-react';

interface AccessGateScreenProps {
  configured: boolean;
  statusWarning?: string | null;
  onAuthenticated: (token: string | null, rememberMe: boolean) => void;
}

const BIOLOGY_TOPIC_TILES = [
  { num: '01', code: 'CELL', name: 'Cell Structure' },
  { num: '03', code: 'ENZ', name: 'Enzymes' },
  { num: '06', code: 'PLN', name: 'Plant Nutrition' },
  { num: '08', code: 'TRN', name: 'Transport' },
  { num: '11', code: 'ATP', name: 'Respiration' },
  { num: '16', code: 'DNA', name: 'Inheritance' },
];

export const AccessGateScreen: React.FC<AccessGateScreenProps> = ({
  configured,
  statusWarning = null,
  onAuthenticated,
}) => {
  const [passcode, setPasscode] = useState<string>('');
  const [confirmPasscode, setConfirmPasscode] = useState<string>('');
  const [rememberMe, setRememberMe] = useState<boolean>(false);
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmed = passcode.trim();
    if (!trimmed) {
      setError('Please enter the access passcode.');
      return;
    }

    if (!configured) {
      if (trimmed.length < 4) {
        setError('Passcode must be at least 4 characters.');
        return;
      }
      if (trimmed !== confirmPasscode.trim()) {
        setError('Passcodes do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint = configured ? '/api/auth/login' : '/api/auth/setup';
      const resp = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          passcode: trimmed,
          rememberMe,
        }),
      });
      const rawText = await resp.text();
      let data: { ok?: boolean; token?: string; error?: string } = {};
      if (rawText) {
        try {
          data = JSON.parse(rawText) as { ok?: boolean; token?: string; error?: string };
        } catch {
          data = {};
        }
      }
      if (!resp.ok || !data.ok) {
        const fallbackMsg =
          resp.status === 404
            ? 'Authentication API returned 404 (not found). Please verify /api/auth routes are deployed.'
            : resp.status >= 500
              ? `Server error (${resp.status}) while verifying passcode.`
              : `Unable to verify passcode (HTTP ${resp.status}).`;
        setError(data.error || fallbackMsg);
        return;
      }
      setPasscode('');
      setConfirmPasscode('');
      onAuthenticated(data.token ?? null, rememberMe);
    } catch {
      setError('Network error while checking passcode. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-[#F3EFE2] dark:bg-[#09130F] text-[#10281E] dark:text-[#F4F2EA] px-4 py-8 sm:px-8">
      <div className="w-full max-w-4xl rounded-2xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        {/* Left Dark Forest Biology Showcase */}
        <div className="lg:col-span-6 bg-[#0E291E] text-[#F4F2EA] p-7 sm:p-10 flex flex-col justify-between gap-8">
          <div className="space-y-6">
            <div className="flex items-center gap-3">
              <img
                src="/assets/aistudio/811534214_18115808767801180_6611378217478419856_n_f27c881c.jpeg"
                alt="Bio O Clock — Biology Topicals Studio Logo"
                className="w-11 h-11 rounded-full object-cover border border-white/20 bg-[#F7F6F0] shrink-0"
              />
              <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
                Biology Topicals Studio
              </span>
            </div>

            <div className="space-y-3">
              <p className="text-[11px] font-mono uppercase tracking-widest text-[#A7C4B5]">
                Cambridge O Level Biology · 5090 · 2016–2026
              </p>
              <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight leading-[1.1] text-white text-balance">
                Topical Past Papers{' '}
                <span className="text-[#F5C518] block">Built For Mastery.</span>
              </h1>
              <p className="text-sm text-[#C8D9CE] leading-relaxed max-w-md">
                Solve original Paper 1 MCQ and Paper 2 Theory topical booklets side-by-side with
                live Answer Keys, Bubble Sheets, Mark Schemes, and Examiner Commentary.
              </p>
            </div>
          </div>

          {/* Subtle Biology 5090 Syllabus Motif */}
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2.5 max-w-xs" aria-hidden="true">
              {BIOLOGY_TOPIC_TILES.map((tile) => (
                <div
                  key={tile.code}
                  className="rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-2"
                >
                  <div className="text-[10px] font-mono tabular-nums text-[#8FAEA0]">{tile.num}</div>
                  <div className="font-display text-lg font-bold text-[#F5C518] leading-tight">
                    {tile.code}
                  </div>
                  <div className="text-[10px] text-[#C8D9CE] truncate">{tile.name}</div>
                </div>
              ))}
            </div>

            <p className="text-xs text-[#9BB7A8] pt-3 border-t border-white/10">
              Cambridge O Level Biology (5090) · Paper 1 MCQ &amp; Paper 2 Theory
            </p>
          </div>
        </div>

        {/* Right Passcode Verification Form */}
        <div className="lg:col-span-6 p-7 sm:p-10 flex flex-col justify-center space-y-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-base font-display font-bold text-[#10281E] dark:text-white">
              {configured ? (
                <>
                  <Lock className="w-4 h-4 text-[#18794E] dark:text-emerald-400 shrink-0" />
                  <span>Sign In to Practice Library</span>
                </>
              ) : (
                <>
                  <KeyRound className="w-4 h-4 text-[#18794E] dark:text-emerald-400 shrink-0" />
                  <span>Set Batch Access Passcode</span>
                </>
              )}
            </div>
            <p className="text-xs text-[#556259] dark:text-[#97A89E] leading-relaxed">
              {configured
                ? 'Enter the batch passcode shared by your teacher to unlock all Paper 1 and Paper 2 topical booklets.'
                : 'First-time setup: create the shared student passcode to protect the topical library before sharing.'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="access-passcode"
                className="block text-xs font-semibold text-[#10281E] dark:text-[#E2ECE6]"
              >
                {configured ? 'Batch Passcode' : 'Create Batch Passcode'}
              </label>
              <div className="relative">
                <input
                  id="access-passcode"
                  type={showPassword ? 'text' : 'password'}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  autoFocus
                  autoComplete={configured ? 'current-password' : 'new-password'}
                  placeholder="Enter passcode..."
                  className="w-full rounded-lg border border-[#D8D1BC] dark:border-[#243B30] bg-white dark:bg-[#0B1712] px-3.5 py-2.5 pr-10 text-sm text-[#10281E] dark:text-white placeholder:text-[#8B968E] focus:outline-none focus:border-[#18794E] dark:focus:border-emerald-400"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide passcode' : 'Show passcode'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#556259] hover:text-[#10281E] dark:hover:text-white"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {!configured && (
              <div className="space-y-1.5">
                <label
                  htmlFor="confirm-passcode"
                  className="block text-xs font-semibold text-[#10281E] dark:text-[#E2ECE6]"
                >
                  Confirm Passcode
                </label>
                <input
                  id="confirm-passcode"
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Re-enter passcode..."
                  className="w-full rounded-lg border border-[#D8D1BC] dark:border-[#243B30] bg-white dark:bg-[#0B1712] px-3.5 py-2.5 text-sm text-[#10281E] dark:text-white placeholder:text-[#8B968E] focus:outline-none focus:border-[#18794E] dark:focus:border-emerald-400"
                />
              </div>
            )}

            <label className="flex items-start gap-2.5 cursor-pointer select-none rounded-lg border border-[#DED9C6] dark:border-[#1E3328] bg-[#F3EFE2]/70 dark:bg-[#0B1712]/70 px-3 py-2.5">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-[#C8C0AA] text-[#18794E] accent-[#18794E]"
              />
              <span className="text-xs leading-snug">
                <span className="block font-semibold text-[#10281E] dark:text-[#E2ECE6]">
                  Keep me logged in
                </span>
                <span className="block text-[#556259] dark:text-[#97A89E] mt-0.5">
                  Check only on your own device. Leave unchecked to require the passcode on refresh.
                </span>
              </span>
            </label>

            {(error || statusWarning) && (
              <div className="rounded-lg border border-red-200 dark:border-red-900 bg-[#FEE2E2] dark:bg-red-950/40 px-3 py-2 text-xs font-medium text-[#DC2626] dark:text-red-300">
                {error || statusWarning}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-lg bg-[#18794E] hover:bg-[#146440] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Verifying...</span>
                </>
              ) : (
                <>
                  <span>{configured ? 'Open Practice Library' : 'Save Passcode & Continue'}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          <p className="text-[11px] text-[#556259] dark:text-[#97A89E] pt-3 border-t border-[#DED9C6] dark:border-[#1E3328]">
            Your solved answers, annotations, notes, and bookmarks remain private in your browser.
          </p>
        </div>
      </div>
    </div>
  );
};
