import { useEffect, useState } from 'react';

const OfflinePage = () => {
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div className="bg-amber-50 border-b border-amber-200 px-4 py-3">
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
        <div role="status" aria-live="polite">
          <p className="font-semibold text-amber-900">
            You're Offline
          </p>
          <p className="text-sm text-amber-800">
            Cached pages may remain available.
            Live products, account services and checkout
            require an internet connection.
          </p>
        </div>

        <button
          type="button"
          onClick={() => window.location.reload()}
          className="px-4 py-2 bg-amber-600 text-white rounded-lg hover:bg-amber-700"
        >
          Try Again
        </button>
      </div>
    </div>
  );
};

export default OfflinePage;
