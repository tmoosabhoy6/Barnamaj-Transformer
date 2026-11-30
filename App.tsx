import React, { useState, useEffect } from 'react';
import { Background } from './components/Background';
import { DataInput } from './components/DataInput';
import { DataReview } from './components/DataReview';
import { SuccessScreen } from './components/SuccessScreen';
import { processERPData } from './services/geminiService';
import {
  initAuth,
  googleSignIn,
  logout,
  fetchSpreadsheetMetadata,
  pushBarnamajToSheet,
  findDataTab,
  DuplicateDateError,
  SpreadsheetMetadata,
  SyncResult,
} from './services/googleSheetsService';
import { AppState, TransformedData } from './types';
import { AlertCircle, X } from 'lucide-react';

const SAVED_SHEET_URL_KEY = 'karbala_barnamaj_sheet_url';

const App: React.FC = () => {
  const [appState, setAppState] = useState<AppState>(AppState.IDLE);
  const [transformedData, setTransformedData] = useState<TransformedData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cachedInput, setCachedInput] = useState<string>('');

  // Google Sheets OAuth & Metadata state
  const [needsAuth, setNeedsAuth] = useState<boolean>(true);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);

  const [sheetUrlInput, setSheetUrlInput] = useState<string>(() => {
    try {
      return localStorage.getItem(SAVED_SHEET_URL_KEY) || '';
    } catch {
      return '';
    }
  });
  const [sheetMeta, setSheetMeta] = useState<SpreadsheetMetadata | null>(null);
  const [isLoadingSheetMeta, setIsLoadingSheetMeta] = useState<boolean>(false);
  const [sheetMetaError, setSheetMetaError] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);

  useEffect(() => {
    const unsubscribe = initAuth(
      (user) => {
        setNeedsAuth(false);
        setUserEmail(user.email || user.displayName || 'Connected');
      },
      () => {
        setNeedsAuth(true);
        setUserEmail(null);
      }
    );
    return () => unsubscribe();
  }, []);

  const handleSheetUrlChange = (val: string) => {
    setSheetUrlInput(val);
    setSheetMetaError(null);
    try {
      localStorage.setItem(SAVED_SHEET_URL_KEY, val);
    } catch {
      // ignore storage errors
    }
  };

  const handleLoadSheetMeta = async (urlOverride?: string) => {
    const targetUrl = (urlOverride ?? sheetUrlInput).trim();
    if (!targetUrl) {
      setSheetMetaError('Please paste your Karbala Daily Barnamaj Google Sheet URL first.');
      return;
    }

    setIsLoadingSheetMeta(true);
    setSheetMetaError(null);
    try {
      const meta = await fetchSpreadsheetMetadata(targetUrl);
      setSheetMeta(meta);
      if (!findDataTab(meta.sheets)) {
        setSheetMetaError(
          `"${meta.title}" has no DATA tab. Pushes are written to the DATA tab, which the Daily tab reads from.`
        );
      }
    } catch (err: any) {
      if (err?.message === 'AUTH_REQUIRED') {
        setNeedsAuth(true);
      } else {
        setSheetMetaError(err?.message || 'Failed to load spreadsheet tabs.');
      }
    } finally {
      setIsLoadingSheetMeta(false);
    }
  };

  useEffect(() => {
    if (!needsAuth && sheetUrlInput.trim() && !sheetMeta && !isLoadingSheetMeta) {
      handleLoadSheetMeta(sheetUrlInput);
    }
  }, [needsAuth]);

  const handleGoogleLogin = async () => {
    setIsLoggingIn(true);
    setError(null);
    setSheetMetaError(null);
    try {
      const res = await googleSignIn();
      if (res) {
        setNeedsAuth(false);
        setUserEmail(res.user.email || res.user.displayName || 'Connected');
        if (sheetUrlInput.trim()) {
          await handleLoadSheetMeta(sheetUrlInput);
        }
      }
    } catch (err: any) {
      console.error('Google login failed:', err);
      setError('Google Sign-In was cancelled or failed. Please try again.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleGoogleLogout = async () => {
    await logout();
    setNeedsAuth(true);
    setUserEmail(null);
    setSheetMeta(null);
  };

  const handleProcessData = async (rawData: string) => {
    setCachedInput(rawData);
    setAppState(AppState.PROCESSING);
    setError(null);
    try {
      const result = await processERPData(rawData);

      const dedupe = (list: any[]) =>
        list.map((item) => ({
          ...item,
          tourId: item.tourId
            ? Array.from(
                new Set(item.tourId.split('/').map((s: string) => s.trim()))
              ).join('/')
            : item.tourId,
        }));

      result.arrivals = dedupe(result.arrivals || []);
      result.departures = dedupe(result.departures || []);

      setTransformedData(result);
      setAppState(AppState.REVIEW);
    } catch (err: any) {
      console.error(err);
      setError(
        err?.message ||
          'Failed to process data. Please ensure the input format is correct and try again.'
      );
      setAppState(AppState.IDLE);
    }
  };

  const handleConfirmPushToSheet = async (allowDuplicateDate = false) => {
    if (!transformedData || !sheetMeta) return;
    const dataTab = findDataTab(sheetMeta.sheets);
    if (!dataTab) {
      setError(
        `"${sheetMeta.title}" has no DATA tab. Pushes are written to the DATA tab, which the Daily tab reads from.`
      );
      return;
    }

    setError(null);
    setAppState(AppState.SENDING);
    try {
      const result = await pushBarnamajToSheet(
        sheetUrlInput,
        sheetMeta.title,
        dataTab,
        transformedData,
        { allowDuplicateDate }
      );
      setSyncResult(result);
      setAppState(AppState.SUCCESS);
    } catch (err: any) {
      if (err instanceof DuplicateDateError) {
        const pushAnyway = window.confirm(
          `${err.message}\n\nPushing again will add a second copy of these rows, ` +
            `so the Daily tab will show them twice and the subvenue totals will be doubled.\n\n` +
            `Press OK to push anyway, or Cancel to stop.`
        );
        if (pushAnyway) {
          await handleConfirmPushToSheet(true);
        } else {
          setAppState(AppState.REVIEW);
        }
        return;
      }
      console.error('Error pushing to Google Sheet:', err);
      if (err?.message === 'AUTH_REQUIRED') {
        setNeedsAuth(true);
        setError('Your Google session expired. Please sign in with Google again.');
      } else {
        setError(
          err?.message ||
            'Failed to push data to the Karbala Daily Barnamaj Google Sheet.'
        );
      }
      setAppState(AppState.REVIEW);
    }
  };

  const resetApp = () => {
    setAppState(AppState.IDLE);
    setTransformedData(null);
    setError(null);
    setCachedInput('');
    setSyncResult(null);
  };

  const handleBackToInput = () => {
    setAppState(AppState.IDLE);
    setError(null);
  };

  const isReview = appState === AppState.REVIEW || appState === AppState.SENDING;

  return (
    <div className="relative min-h-screen lg:h-screen w-full text-slate-200 font-sans selection:bg-cyan-500/30 selection:text-cyan-100 lg:overflow-hidden flex flex-col">
      <Background />

      <header
        className={`relative text-center z-10 shrink-0 transition-all duration-200 ${
          isReview ? 'pt-2.5 pb-1.5' : 'pt-8 pb-6'
        }`}
      >
        <div className="flex flex-col items-center justify-center">
          <h1
            className={`font-arabic font-bold text-white tracking-wide ${
              isReview ? 'text-2xl md:text-3xl' : 'text-5xl md:text-6xl'
            }`}
          >
            كربلاء المعلى
          </h1>
          <p
            className={`font-semibold tracking-[0.2em] uppercase text-cyan-300/90 ${
              isReview ? 'text-[10px] mt-0.5' : 'text-sm md:text-base mt-2'
            }`}
          >
            Barnamaj Transformer
          </p>
        </div>
      </header>

      <main
        className={`flex-1 relative z-10 flex flex-col min-h-0 w-full ${
          isReview ? 'px-3 md:px-5 pb-3' : 'px-4 container mx-auto pb-8'
        }`}
      >
        {error && (
          <div className="max-w-2xl mx-auto mb-2.5 shrink-0 w-full">
            <div className="px-4 py-2.5 bg-rose-950/90 text-rose-200 rounded-xl border border-rose-500/40 shadow-lg flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <AlertCircle className="shrink-0 text-rose-400" size={18} />
                <p className="text-xs md:text-sm font-medium">{error}</p>
              </div>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-rose-300 hover:text-white p-1"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        )}

        {(appState === AppState.IDLE || appState === AppState.PROCESSING) && (
          <div className="flex-1 flex items-center justify-center">
            <DataInput
              initialValue={cachedInput}
              onProcess={handleProcessData}
              isProcessing={appState === AppState.PROCESSING}
            />
          </div>
        )}

        {isReview && transformedData && (
          <DataReview
            data={transformedData}
            onConfirmPush={() => handleConfirmPushToSheet()}
            onBack={handleBackToInput}
            onUpdate={setTransformedData}
            isSending={appState === AppState.SENDING}
            needsAuth={needsAuth}
            userEmail={userEmail}
            isLoggingIn={isLoggingIn}
            onGoogleLogin={handleGoogleLogin}
            onGoogleLogout={handleGoogleLogout}
            sheetUrlInput={sheetUrlInput}
            onSheetUrlChange={handleSheetUrlChange}
            sheetMeta={sheetMeta}
            isLoadingSheetMeta={isLoadingSheetMeta}
            sheetMetaError={sheetMetaError}
            onLoadSheetMeta={() => handleLoadSheetMeta()}
          />
        )}

        {appState === AppState.SUCCESS && transformedData && (
          <SuccessScreen
            date={transformedData.processingDate}
            syncResult={syncResult}
            onReset={resetApp}
          />
        )}
      </main>
    </div>
  );
};

export default App;