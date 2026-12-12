import React from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, showIOSGuide, setShowIOSGuide, triggerInstall } =
    usePWAInstall();

  if (isInstalled || !isInstallable) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void triggerInstall()}
        title="Install Biology Topicals Studio for offline study"
        className="px-2.5 py-1.5 rounded-lg bg-[#18794E] hover:bg-[#13623E] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Install App</span>
      </button>

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#09130F]/70 p-4"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <img
                  src="/assets/aistudio/811534214_18115808767801180_6611378217478419856_n_f27c881c.jpeg"
                  alt="Bio O Clock — Biology Topicals Studio Icon"
                  className="w-10 h-10 rounded-full object-cover border border-[#DED9C6] dark:border-[#243D30] bg-[#F7F6F0]"
                />
                <div>
                  <h2 className="font-display text-sm font-bold text-[#10281E] dark:text-[#F4F2EA]">
                    Install Biology Topicals Studio
                  </h2>
                  <p className="text-[11px] text-[#556259] dark:text-[#98A89D]">
                    Add to Home Screen for offline study
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label="Close install instructions"
                className="p-1.5 rounded-lg text-[#556259] dark:text-[#98A89D] hover:bg-[#EAE5D3] dark:hover:bg-[#16271E]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ol className="space-y-2.5 text-xs text-[#10281E] dark:text-[#E2ECE6]">
              <li className="flex items-start gap-2.5 rounded-lg border border-[#DED9C6] dark:border-[#1E3328] bg-[#F3EFE2]/70 dark:bg-[#16271E] p-2.5">
                <span className="font-mono font-bold text-[#18794E] dark:text-emerald-400">
                  1.
                </span>
                <span className="leading-relaxed">
                  Tap the{' '}
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <Share className="w-3.5 h-3.5 text-[#18794E] dark:text-emerald-400" /> Share
                  </span>{' '}
                  button in Safari&apos;s toolbar.
                </span>
              </li>
              <li className="flex items-start gap-2.5 rounded-lg border border-[#DED9C6] dark:border-[#1E3328] bg-[#F3EFE2]/70 dark:bg-[#16271E] p-2.5">
                <span className="font-mono font-bold text-[#18794E] dark:text-emerald-400">
                  2.
                </span>
                <span className="leading-relaxed">
                  Scroll down and tap <strong>Add to Home Screen</strong>.
                </span>
              </li>
            </ol>

            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2 rounded-lg bg-[#18794E] hover:bg-[#13623E] text-white text-xs font-semibold transition-colors"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
