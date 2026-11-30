import React, { useState } from 'react';
import {
  FileSpreadsheet,
  Plane,
  PlaneLanding,
  PlaneTakeoff,
  AlertTriangle,
  ArrowLeft,
  Wand2,
  Search,
  Bus,
  ArrowRight,
  CheckCircle2,
  RefreshCw,
  LogOut,
  X,
  ShieldCheck,
  Download,
} from 'lucide-react';
import { TransformedData, TransportRecord, calculateOutTime } from '../types';
import { resolveFlightTimes } from '../services/geminiService';
import { SpreadsheetMetadata } from '../services/googleSheetsService';

interface DataReviewProps {
  data: TransformedData;
  onConfirmPush: (
    sheetInput: string,
    spreadsheetTitle: string,
    sheetTabTitle: string,
    sheetId: number,
    writeMode: 'auto' | 'data_table' | 'update_tab' | 'append_block'
  ) => void;
  onBack: () => void;
  onUpdate: (data: TransformedData) => void;
  isSending: boolean;
  needsAuth: boolean;
  userEmail: string | null;
  isLoggingIn: boolean;
  onGoogleLogin: () => void;
  onGoogleLogout: () => void;
  sheetUrlInput: string;
  onSheetUrlChange: (val: string) => void;
  sheetMeta: SpreadsheetMetadata | null;
  selectedSheetTab: string;
  onSelectSheetTab: (tabTitle: string) => void;
  isLoadingSheetMeta: boolean;
  sheetMetaError: string | null;
  onLoadSheetMeta: () => void;
}

export const DataReview: React.FC<DataReviewProps> = ({
  data,
  onConfirmPush,
  onBack,
  onUpdate,
  isSending,
  needsAuth,
  userEmail,
  isLoggingIn,
  onGoogleLogin,
  onGoogleLogout,
  sheetUrlInput,
  onSheetUrlChange,
  sheetMeta,
  selectedSheetTab,
  onSelectSheetTab,
  isLoadingSheetMeta,
  sheetMetaError,
  onLoadSheetMeta,
}) => {
  const [isResolving, setIsResolving] = useState(false);
  const [resolvingRowKey, setResolvingRowKey] = useState<string | null>(null);
  const [resolveNotice, setResolveNotice] = useState<string | null>(null);
  const [writeMode, setWriteMode] = useState<
    'auto' | 'data_table' | 'update_tab' | 'append_block'
  >('auto');
  const [showConfirmModal, setShowConfirmModal] = useState(false);

  const arrivals = data.arrivals || [];
  const departures = data.departures || [];

  const subvenue = {
    karbalaToNajaf: data.subvenue?.karbalaToNajaf ?? 0,
    najafToKarbala: data.subvenue?.najafToKarbala ?? 0,
  };

  const arrivalPax = arrivals.reduce((sum, r) => sum + (Number(r.pax) || 0), 0);
  const departurePax = departures.reduce((sum, r) => sum + (Number(r.pax) || 0), 0);

  const isWarningTime = (t: string) => (t || '').toLowerCase().includes('check');

  const warnings = [...arrivals, ...departures].filter((f) => isWarningTime(f.time));

  const lookupResolvedTime = (
    resolvedMap: Record<string, string>,
    flight: string,
    type: 'arrival' | 'departure'
  ): string | undefined => {
    const clean = (flight || '').trim();
    const compact = clean.replace(/\s+/g, '');
    return (
      resolvedMap[`${clean}_${type}`] ||
      resolvedMap[`${compact}_${type}`] ||
      resolvedMap[clean] ||
      resolvedMap[compact]
    );
  };

  const handleResolveTimes = async () => {
    if (warnings.length === 0) return;
    setIsResolving(true);
    setResolveNotice(null);

    const pendingRequests: {
      flight: string;
      type: 'arrival' | 'departure';
      route?: string;
    }[] = [];

    arrivals.forEach((f) => {
      if (isWarningTime(f.time) && f.flight && f.flight.trim().toUpperCase() !== 'NA') {
        pendingRequests.push({ flight: f.flight, type: 'arrival', route: f.route });
      }
    });

    departures.forEach((f) => {
      if (isWarningTime(f.time) && f.flight && f.flight.trim().toUpperCase() !== 'NA') {
        pendingRequests.push({ flight: f.flight, type: 'departure', route: f.route });
      }
    });

    try {
      const resolvedMap =
        pendingRequests.length > 0
          ? await resolveFlightTimes(pendingRequests, data.processingDate)
          : {};

      let resolvedCount = 0;

      const updatedArrivals = arrivals.map((f) => {
        if (!isWarningTime(f.time)) return f;
        const found = lookupResolvedTime(resolvedMap, f.flight, 'arrival');
        if (found) {
          resolvedCount++;
          return { ...f, time: found };
        }
        return f;
      });

      const updatedDepartures = departures.map((f) => {
        if (!isWarningTime(f.time)) return f;
        const found = lookupResolvedTime(resolvedMap, f.flight, 'departure');
        if (found) {
          resolvedCount++;
          return {
            ...f,
            time: found,
            outTime: calculateOutTime(found, f.route),
          };
        }
        return f;
      });

      onUpdate({
        ...data,
        arrivals: updatedArrivals,
        departures: updatedDepartures,
      });

      if (resolvedCount > 0) {
        setResolveNotice(
          `Updated ${resolvedCount} flight time${resolvedCount > 1 ? 's' : ''} via Google Search.`
        );
      } else {
        setResolveNotice(
          'Could not find exact times automatically. Please verify or enter time manually.'
        );
      }
    } catch (error) {
      console.error('Error resolving flights:', error);
      setResolveNotice('Error searching flight schedules. Please try again.');
    } finally {
      setIsResolving(false);
    }
  };

  const handleResolveSingleRow = async (
    listType: 'arrivals' | 'departures',
    index: number
  ) => {
    const list = listType === 'arrivals' ? arrivals : departures;
    const row = list[index];
    if (!row || !row.flight || row.flight.trim().toUpperCase() === 'NA') return;

    const rowKey = `${listType}-${index}`;
    setResolvingRowKey(rowKey);
    setResolveNotice(null);

    const flightType: 'arrival' | 'departure' =
      listType === 'arrivals' ? 'arrival' : 'departure';

    try {
      const resolvedMap = await resolveFlightTimes(
        [{ flight: row.flight, type: flightType, route: row.route }],
        data.processingDate
      );
      const found = lookupResolvedTime(resolvedMap, row.flight, flightType);
      if (found) {
        updateRecord(listType, index, 'time', found);
        setResolveNotice(`Updated ${row.flight} (${flightType}) to ${found}`);
      } else {
        setResolveNotice(`No schedule found on Google for ${row.flight}`);
      }
    } catch (err) {
      console.error('Failed to resolve single flight:', err);
    } finally {
      setResolvingRowKey(null);
    }
  };

  const updateRecord = (
    list: 'arrivals' | 'departures',
    index: number,
    field: keyof TransportRecord,
    value: any
  ) => {
    const newList = [...(list === 'arrivals' ? arrivals : departures)];
    const updatedRow: TransportRecord = { ...newList[index], [field]: value };
    if (list === 'departures' && (field === 'time' || field === 'route')) {
      updatedRow.outTime = calculateOutTime(updatedRow.time, updatedRow.route);
    }
    newList[index] = updatedRow;
    onUpdate({ ...data, [list]: newList });
  };

  const handleExportCSV = () => {
    const headers = [
      'Processing_Date',
      'Type',
      'Group_Name',
      'Pax',
      'Route',
      'Flight',
      'Time',
      'Vehicle',
      'Tags',
      'Tour_IDs',
      'Out Timing',
    ];

    const csvRows: (string | number)[][] = [headers];

    arrivals.forEach((r) => {
      csvRows.push([
        data.processingDate,
        'Arrival',
        r.tourId || '',
        Number(r.pax) || 0,
        r.route || '',
        r.flight || '',
        r.time || '',
        '',
        r.tags || '',
        r.tourCodes || '',
        '',
      ]);
    });

    departures.forEach((r) => {
      const outTiming =
        (r.outTime && r.outTime.trim()) || calculateOutTime(r.time, r.route);
      csvRows.push([
        data.processingDate,
        'Departure',
        r.tourId || '',
        Number(r.pax) || 0,
        r.route || '',
        r.flight || '',
        r.time || '',
        '',
        r.tags || '',
        r.tourCodes || '',
        outTiming || '',
      ]);
    });

    csvRows.push([
      data.processingDate,
      'Subvenue',
      'Karbala to Najaf',
      subvenue.karbalaToNajaf,
      'Karbala to Najaf',
      '',
      '',
      '',
      '',
      '',
      '',
    ]);

    csvRows.push([
      data.processingDate,
      'Subvenue',
      'Najaf to Karbala',
      subvenue.najafToKarbala,
      'Najaf to Karbala',
      '',
      '',
      '',
      '',
      '',
      '',
    ]);

    const escapeCell = (val: string | number) => {
      const str = String(val ?? '');
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const csvContent = csvRows.map((r) => r.map(escapeCell).join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute(
      'download',
      `Karbala_Daily_Barnamaj_${data.processingDate || 'Export'}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const currentTabObj =
    sheetMeta?.sheets.find((s) => s.title === selectedSheetTab) ||
    sheetMeta?.sheets[0];

  const handleInitiatePush = () => {
    if (needsAuth) {
      onGoogleLogin();
      return;
    }
    if (!sheetMeta || !currentTabObj) {
      onLoadSheetMeta();
      return;
    }
    setShowConfirmModal(true);
  };

  const handleExecuteConfirmedPush = () => {
    if (!sheetMeta || !currentTabObj) return;
    setShowConfirmModal(false);
    onConfirmPush(
      sheetUrlInput,
      sheetMeta.title,
      currentTabObj.title,
      currentTabObj.sheetId,
      writeMode
    );
  };

  const renderTable = (
    listType: 'arrivals' | 'departures',
    rows: TransportRecord[],
    accent: 'cyan' | 'rose'
  ) => {
    const isCyan = accent === 'cyan';
    const isDeparture = listType === 'departures';

    if (rows.length === 0) {
      return (
        <div className="h-full min-h-[200px] flex flex-col items-center justify-center text-slate-500 gap-2">
          {isCyan ? (
            <PlaneLanding size={28} className="opacity-40" />
          ) : (
            <PlaneTakeoff size={28} className="opacity-40" />
          )}
          <span className="text-sm font-medium">
            No Scheduled {isCyan ? 'Arrivals' : 'Departures'}
          </span>
        </div>
      );
    }

    return (
      <table className="w-full text-left border-collapse table-fixed">
        <thead className="sticky top-0 bg-navy-950 z-10 text-slate-400 text-[11px] font-semibold uppercase tracking-wider border-b border-white/10">
          {isDeparture ? (
            <tr>
              <th className="w-[13%] py-2.5 pl-4">Tour ID</th>
              <th className="w-[21%] py-2.5 px-1.5">Group</th>
              <th className="w-[9%] py-2.5 text-center">Pax</th>
              <th className="w-[10%] py-2.5 text-center">Airport</th>
              <th className="w-[12%] py-2.5 px-1.5">Flight</th>
              <th className="w-[18%] py-2.5 px-1.5 text-right">Time</th>
              <th className="w-[17%] py-2.5 pr-4 text-right text-rose-300">
                Out Timing
              </th>
            </tr>
          ) : (
            <tr>
              <th className="w-[15%] py-2.5 pl-4">Tour ID</th>
              <th className="w-[27%] py-2.5 px-2">Group</th>
              <th className="w-[10%] py-2.5 text-center">Pax</th>
              <th className="w-[11%] py-2.5 text-center">Airport</th>
              <th className="w-[14%] py-2.5 px-2">Flight</th>
              <th className="w-[23%] py-2.5 pr-4 text-right">Time</th>
            </tr>
          )}
        </thead>
        <tbody className="divide-y divide-white/5 text-sm">
          {rows.map((row, i) => {
            const hasWarning = isWarningTime(row.time);
            const rowKey = `${listType}-${i}`;
            const isRowLoading = resolvingRowKey === rowKey;
            const computedOutTime = isDeparture
              ? row.outTime !== undefined && row.outTime !== ''
                ? row.outTime
                : calculateOutTime(row.time, row.route)
              : '';

            return (
              <tr
                key={i}
                className={`transition-colors ${
                  hasWarning
                    ? 'bg-amber-500/10 hover:bg-amber-500/15'
                    : 'hover:bg-white/[0.04]'
                }`}
              >
                {/* Tour Codes */}
                <td className="py-2 pl-4 pr-1 align-middle">
                  <input
                    value={row.tourCodes}
                    onChange={(e) =>
                      updateRecord(listType, i, 'tourCodes', e.target.value)
                    }
                    title={row.tourCodes}
                    className={`w-full bg-transparent font-mono text-xs tabular-nums ${
                      isCyan ? 'text-cyan-300' : 'text-rose-300'
                    } focus:text-white focus:outline-none border-b border-transparent focus:border-white/30 py-0.5`}
                  />
                </td>

                {/* Group Name (tourId) */}
                <td className="py-2 px-2 align-middle">
                  <input
                    value={row.tourId}
                    onChange={(e) =>
                      updateRecord(listType, i, 'tourId', e.target.value)
                    }
                    title={row.tourId}
                    className="w-full bg-transparent font-semibold text-slate-100 text-xs md:text-sm focus:outline-none border-b border-transparent focus:border-white/30 py-0.5"
                  />
                </td>

                {/* Pax */}
                <td className="py-2 px-1 text-center align-middle">
                  <input
                    type="number"
                    value={row.pax}
                    onChange={(e) =>
                      updateRecord(
                        listType,
                        i,
                        'pax',
                        parseInt(e.target.value, 10) || 0
                      )
                    }
                    className="w-12 py-1 text-center bg-navy-950/90 rounded-md text-xs md:text-sm font-mono font-bold tabular-nums text-white border border-white/10 focus:outline-none focus:border-cyan-400"
                  />
                </td>

                {/* Route (BA / NA) */}
                <td className="py-2 px-1 text-center align-middle">
                  <div className="flex justify-center">
                    <div
                      className={`inline-flex items-center justify-center w-11 py-1 rounded-md border text-xs font-mono font-bold uppercase ${
                        row.route === 'BA'
                          ? 'text-amber-300 bg-amber-950/50 border-amber-500/30'
                          : 'text-sky-300 bg-sky-950/50 border-sky-500/30'
                      }`}
                      title={
                        row.route === 'BA'
                          ? 'Baghdad International Airport (BGW)'
                          : 'Al Najaf International Airport (NJF)'
                      }
                    >
                      <input
                        value={row.route}
                        onChange={(e) =>
                          updateRecord(
                            listType,
                            i,
                            'route',
                            e.target.value.toUpperCase()
                          )
                        }
                        className="w-full bg-transparent text-center focus:outline-none uppercase"
                      />
                    </div>
                  </div>
                </td>

                {/* Flight Code */}
                <td className="py-2 px-2 align-middle">
                  <input
                    value={row.flight}
                    onChange={(e) =>
                      updateRecord(listType, i, 'flight', e.target.value)
                    }
                    className="w-full bg-transparent font-mono font-semibold text-xs md:text-sm text-slate-200 focus:text-white focus:outline-none border-b border-transparent focus:border-white/30 py-0.5"
                  />
                </td>

                {/* Scheduled Time + Quick Search */}
                <td className="py-2 pr-3 pl-1 text-right align-middle">
                  <div className="flex items-center justify-end gap-1.5">
                    {hasWarning && (
                      <AlertTriangle
                        size={14}
                        className="text-amber-400 shrink-0"
                        title="Multiple times found in ERP rows — click Resolve Warnings or the search icon to fetch exact time via Google Search"
                      />
                    )}
                    <input
                      value={hasWarning ? 'Check Time' : row.time}
                      onFocus={() => {
                        if (hasWarning) {
                          updateRecord(listType, i, 'time', '');
                        }
                      }}
                      onChange={(e) =>
                        updateRecord(listType, i, 'time', e.target.value)
                      }
                      placeholder="HH:MM AM/PM"
                      title={row.time}
                      className={`w-full bg-transparent text-right font-mono text-xs md:text-sm font-bold tabular-nums focus:outline-none border-b border-transparent focus:border-white/40 py-0.5 ${
                        hasWarning
                          ? 'text-amber-300'
                          : 'text-slate-100 focus:text-white'
                      }`}
                    />
                    {row.flight && row.flight.trim().toUpperCase() !== 'NA' && (
                      <button
                        type="button"
                        onClick={() => handleResolveSingleRow(listType, i)}
                        disabled={isResolving || isRowLoading}
                        title={`Search Google for ${row.flight} ${
                          listType === 'arrivals' ? 'arrival' : 'departure'
                        } time`}
                        className={`p-1 rounded-md transition-colors shrink-0 ${
                          hasWarning
                            ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 border border-amber-500/30'
                            : 'text-slate-500 hover:text-slate-200 hover:bg-white/10'
                        }`}
                      >
                        {isRowLoading ? (
                          <div className="w-3.5 h-3.5 border-2 border-current/30 border-t-current rounded-full animate-spin" />
                        ) : (
                          <Search size={13} />
                        )}
                      </button>
                    )}
                  </div>
                </td>

                {/* Out Timing (Departures Only: -7h for BA, -6h for NA) */}
                {isDeparture && (
                  <td className="py-2 pr-4 pl-1 text-right align-middle">
                    <input
                      value={hasWarning ? '' : computedOutTime}
                      onChange={(e) =>
                        updateRecord(listType, i, 'outTime', e.target.value)
                      }
                      placeholder={hasWarning ? 'Pending' : '--:--'}
                      title={`Out Timing: ${
                        row.route === 'BA'
                          ? '7 hours before Baghdad Airport flight'
                          : '6 hours before Najaf Airport flight'
                      } (Exported to Col K)`}
                      className="w-full bg-rose-950/40 text-right font-mono text-xs md:text-sm font-bold tabular-nums text-rose-300 placeholder:text-slate-500 focus:text-white focus:outline-none px-1.5 py-0.5 rounded border border-rose-500/25 focus:border-rose-400"
                    />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 w-full gap-2.5 pb-2">
      {/* Top Control & Google Sheets Sync Bar */}
      <div className="flex-none flex flex-col gap-2.5 bg-navy-900/95 px-4 py-3 rounded-xl border border-white/10 shadow-lg">
        {/* Row 1: Dashboard Summary, Date & Primary Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3.5">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-cyan-500/15 border border-cyan-500/30 rounded-lg">
                <Plane size={18} className="text-cyan-400" />
              </div>
              <div>
                <h2 className="text-sm md:text-base font-bold text-white leading-tight">
                  Operation Dashboard
                </h2>
                <div className="flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                  <span>
                    {arrivals.length} Arrivals ({arrivalPax} pax)
                  </span>
                  <span>·</span>
                  <span>
                    {departures.length} Departures ({departurePax} pax)
                  </span>
                  {warnings.length > 0 && (
                    <>
                      <span>·</span>
                      <span className="text-amber-400 font-semibold">
                        {warnings.length} Time Warning{warnings.length > 1 ? 's' : ''}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="h-6 w-px bg-white/10 hidden sm:block" />

            <div className="flex items-center gap-2">
              <span className="text-slate-400 text-xs font-semibold">Date:</span>
              <input
                value={data.processingDate || ''}
                onChange={(e) =>
                  onUpdate({ ...data, processingDate: e.target.value })
                }
                className="px-2.5 py-1 bg-navy-950 text-cyan-300 rounded-lg font-mono font-bold text-xs md:text-sm border border-cyan-500/30 focus:outline-none focus:border-cyan-400 transition-colors w-28 text-center tabular-nums"
              />
            </div>

            {resolveNotice && (
              <div className="flex items-center gap-1.5 text-xs text-emerald-300 bg-emerald-950/60 border border-emerald-500/30 px-2.5 py-1 rounded-lg">
                <CheckCircle2 size={13} className="shrink-0 text-emerald-400" />
                <span>{resolveNotice}</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {warnings.length > 0 && (
              <button
                type="button"
                onClick={handleResolveTimes}
                disabled={isResolving || isSending}
                className="px-3.5 py-1.5 rounded-lg bg-amber-500/20 text-amber-200 border border-amber-500/40 hover:bg-amber-500/30 font-semibold transition-colors flex items-center gap-1.5 text-xs disabled:opacity-50"
              >
                {isResolving ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-amber-200/30 border-t-amber-200 rounded-full animate-spin" />
                    <span>Searching Google...</span>
                  </>
                ) : (
                  <>
                    <Wand2 size={14} className="text-amber-300" />
                    <span>
                      Resolve {warnings.length} Warning{warnings.length > 1 ? 's' : ''}
                    </span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onBack}
              disabled={isSending || isResolving}
              className="px-3.5 py-1.5 rounded-lg border border-white/10 bg-white/5 text-slate-300 font-semibold hover:bg-white/10 hover:text-white transition-colors flex items-center gap-1.5 text-xs disabled:opacity-50"
            >
              <ArrowLeft size={14} />
              <span>Edit Input</span>
            </button>

            <button
              type="button"
              onClick={handleExportCSV}
              disabled={isSending || isResolving}
              title="Download CSV with Column K (Out Timing)"
              className="px-3.5 py-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-300 font-semibold hover:bg-cyan-500/20 hover:text-white transition-colors flex items-center gap-1.5 text-xs disabled:opacity-50"
            >
              <Download size={14} />
              <span>Export CSV</span>
            </button>

            <button
              type="button"
              onClick={handleInitiatePush}
              disabled={isSending || isResolving || isLoadingSheetMeta}
              className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold transition-colors flex items-center gap-2 text-xs md:text-sm shadow-md disabled:opacity-50"
            >
              {isSending ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Pushing to Sheet...</span>
                </>
              ) : (
                <>
                  <FileSpreadsheet size={15} />
                  <span>Push to Google Sheet</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Row 2: Google Sheets Connection & Target Sheet Tab Selector */}
        <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-400 shrink-0">
              <FileSpreadsheet size={14} />
              <span>Karbala Daily Barnamaj Sheet:</span>
            </span>

            <div className="flex items-center gap-1.5 flex-1 max-w-md">
              <input
                type="text"
                value={sheetUrlInput}
                onChange={(e) => onSheetUrlChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onLoadSheetMeta();
                  }
                }}
                placeholder="Paste Google Sheet URL or Spreadsheet ID..."
                className="w-full px-2.5 py-1 bg-navy-950 text-slate-200 rounded-lg border border-white/15 focus:outline-none focus:border-emerald-400 font-mono text-xs"
              />
              <button
                type="button"
                onClick={onLoadSheetMeta}
                disabled={isLoadingSheetMeta || needsAuth || !sheetUrlInput.trim()}
                title="Load spreadsheet tabs"
                className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25 font-semibold transition-colors flex items-center gap-1 shrink-0 disabled:opacity-40"
              >
                <RefreshCw
                  size={12}
                  className={isLoadingSheetMeta ? 'animate-spin' : ''}
                />
                <span>Load Tabs</span>
              </button>
            </div>

            {sheetMeta && sheetMeta.sheets.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-slate-400 font-medium">
                  Document:{' '}
                  <strong className="text-white">{sheetMeta.title}</strong>
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-400">Tab:</span>
                  <select
                    value={selectedSheetTab}
                    onChange={(e) => onSelectSheetTab(e.target.value)}
                    className="px-2 py-1 bg-navy-950 text-emerald-300 font-semibold rounded-lg border border-emerald-500/30 focus:outline-none focus:border-emerald-400 text-xs"
                  >
                    {sheetMeta.sheets.map((s) => (
                      <option key={s.sheetId} value={s.title}>
                        {s.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-slate-400">Mode:</span>
                  <select
                    value={writeMode}
                    onChange={(e) =>
                      setWriteMode(
                        e.target.value as
                          | 'auto'
                          | 'data_table'
                          | 'update_tab'
                          | 'append_block'
                      )
                    }
                    className="px-2 py-1 bg-navy-950 text-slate-200 rounded-lg border border-white/15 focus:outline-none focus:border-cyan-400 text-xs"
                  >
                    <option value="auto">
                      Auto (DATA Tab Columns A–K / Daily Template)
                    </option>
                    <option value="data_table">
                      DATA Tab Rows (Cols A–K incl. Out Timing)
                    </option>
                    <option value="update_tab">
                      Update Visual Template (استلام / مغادرة / SUBVENUE)
                    </option>
                    <option value="append_block">
                      Append Visual Block at Bottom
                    </option>
                  </select>
                </div>
              </div>
            )}

            {sheetMetaError && (
              <span className="text-rose-400 font-medium">{sheetMetaError}</span>
            )}
          </div>

          {/* Google Auth Status / Official Sign-in Button */}
          <div className="flex items-center gap-2 ml-auto shrink-0">
            {needsAuth ? (
              <button
                type="button"
                onClick={onGoogleLogin}
                disabled={isLoggingIn}
                className="gsi-material-button"
              >
                <div className="gsi-material-button-state"></div>
                <div className="gsi-material-button-content-wrapper">
                  <div className="gsi-material-button-icon">
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      xmlnsXlink="http://www.w3.org/1999/xlink"
                      style={{ display: 'block' }}
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      ></path>
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      ></path>
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      ></path>
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      ></path>
                      <path fill="none" d="M0 0h48v48H0z"></path>
                    </svg>
                  </div>
                  <span className="gsi-material-button-contents">
                    {isLoggingIn ? 'Signing in...' : 'Sign in with Google'}
                  </span>
                  <span style={{ display: 'none' }}>Sign in with Google</span>
                </div>
              </button>
            ) : (
              <div className="flex items-center gap-2 bg-navy-950/90 px-2.5 py-1 rounded-lg border border-white/10">
                <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                <span className="text-slate-300 font-medium truncate max-w-[180px]">
                  {userEmail || 'Google Connected'}
                </span>
                <button
                  type="button"
                  onClick={onGoogleLogout}
                  title="Sign out of Google"
                  className="text-slate-400 hover:text-rose-300 p-0.5 transition-colors"
                >
                  <LogOut size={13} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Split Section (Arrivals & Departures) */}
      <div className="flex-1 min-h-[280px] grid grid-cols-1 xl:grid-cols-2 gap-3">
        {/* Arrivals Panel */}
        <div className="flex flex-col bg-navy-900/90 rounded-xl border border-white/10 overflow-hidden shadow-lg min-h-0">
          <div className="flex-none px-5 py-2.5 flex items-center justify-between border-b border-white/10 bg-navy-950/60">
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 bg-cyan-500/10 text-cyan-400 rounded-lg border border-cyan-500/20">
                <PlaneLanding size={18} />
              </div>
              <div>
                <h3 className="text-base font-bold text-white leading-none">
                  Arrivals (استلام)
                </h3>
                <span className="text-[11px] text-slate-400">
                  Airport → Subvenue (Najaf / Karbala)
                </span>
              </div>
            </div>
            <div className="flex items-center gap-4 font-mono tabular-nums text-right">
              <div>
                <div className="text-lg font-bold text-cyan-300 leading-none">
                  {arrivals.length}
                </div>
                <div className="text-[10px] text-slate-400 uppercase">Flights</div>
              </div>
              <div className="h-6 w-px bg-white/10" />
              <div>
                <div className="text-lg font-bold text-white leading-none">
                  {arrivalPax}
                </div>
                <div className="text-[10px] text-slate-400 uppercase">Total Pax</div>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar">
            {renderTable('arrivals', arrivals, 'cyan')}
          </div>
        </div>

        {/* Departures Panel */}
        <div className="flex flex-col bg-navy-900/90 rounded-xl border border-white/10 overflow-hidden shadow-lg min-h-0">
          <div className="flex-none px-5 py-2.5 flex items-center justify-between border-b border-white/10 bg-navy-950/60">
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 bg-rose-500/10 text-rose-400 rounded-lg border border-rose-500/20">
                <PlaneTakeoff size={18} />
              </div>
              <div>
                <h3 className="text-base font-bold text-white leading-none">
                  Departures (مغادرة)
                </h3>
                <span className="text-[11px] text-slate-400">
                  Subvenue → Airport · Out Timing: -7h (BA) / -6h (NA) → Col K
                </span>
              </div>
            </div>
            <div className="flex items-center gap-4 font-mono tabular-nums text-right">
              <div>
                <div className="text-lg font-bold text-rose-300 leading-none">
                  {departures.length}
                </div>
                <div className="text-[10px] text-slate-400 uppercase">Flights</div>
              </div>
              <div className="h-6 w-px bg-white/10" />
              <div>
                <div className="text-lg font-bold text-white leading-none">
                  {departurePax}
                </div>
                <div className="text-[10px] text-slate-400 uppercase">Total Pax</div>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar">
            {renderTable('departures', departures, 'rose')}
          </div>
        </div>
      </div>

      {/* Bottom Subvenue Transfers Section — Clean, Unclipped, High-Visibility */}
      <div className="flex-none w-full rounded-xl border border-white/10 bg-navy-900/95 shadow-lg overflow-hidden">
        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-white/10">
          {/* Karbala -> Najaf */}
          <div className="px-6 py-3 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="p-2 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 shrink-0">
                <Bus size={18} />
              </div>
              <div>
                <div className="flex items-center gap-2 text-sm md:text-base font-bold text-white">
                  <span>Karbala</span>
                  <ArrowRight size={15} className="text-indigo-400" />
                  <span>Najaf</span>
                </div>
                <p className="text-xs text-slate-400">
                  Subvenue Row 1 (Transport = Yes)
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <input
                type="number"
                value={subvenue.karbalaToNajaf}
                onChange={(e) =>
                  onUpdate({
                    ...data,
                    subvenue: {
                      ...data.subvenue,
                      karbalaToNajaf: parseInt(e.target.value, 10) || 0,
                    },
                  })
                }
                className="w-24 md:w-28 py-1 px-3 text-center text-xl md:text-2xl font-mono font-bold tabular-nums text-white bg-navy-950 rounded-lg border border-indigo-500/30 focus:outline-none focus:border-indigo-400 transition-colors"
              />
              <span className="text-xs font-bold uppercase tracking-wider text-indigo-300">
                Pax
              </span>
            </div>
          </div>

          {/* Najaf -> Karbala */}
          <div className="px-6 py-3 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="p-2 rounded-lg bg-purple-500/15 border border-purple-500/30 text-purple-300 shrink-0">
                <Bus size={18} />
              </div>
              <div>
                <div className="flex items-center gap-2 text-sm md:text-base font-bold text-white">
                  <span>Najaf</span>
                  <ArrowRight size={15} className="text-purple-400" />
                  <span>Karbala</span>
                </div>
                <p className="text-xs text-slate-400">
                  Subvenue Row 2 (Transport = Yes)
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <input
                type="number"
                value={subvenue.najafToKarbala}
                onChange={(e) =>
                  onUpdate({
                    ...data,
                    subvenue: {
                      ...data.subvenue,
                      najafToKarbala: parseInt(e.target.value, 10) || 0,
                    },
                  })
                }
                className="w-24 md:w-28 py-1 px-3 text-center text-xl md:text-2xl font-mono font-bold tabular-nums text-white bg-navy-950 rounded-lg border border-purple-500/30 focus:outline-none focus:border-purple-400 transition-colors"
              />
              <span className="text-xs font-bold uppercase tracking-wider text-purple-300">
                Pax
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Mandatory User Confirmation Modal before Mutating Google Sheet */}
      {showConfirmModal && sheetMeta && currentTabObj && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-navy-900 border border-white/15 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-navy-950 border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                  <ShieldCheck size={18} />
                </div>
                <h3 className="text-base font-bold text-white">
                  Confirm Google Sheet Update
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 space-y-4 text-sm text-slate-300">
              <p>
                You are about to write the processed{' '}
                <strong className="text-white">Karbala Daily Barnamaj</strong> schedule
                for <strong className="text-cyan-300 font-mono">{data.processingDate}</strong>{' '}
                to your Google Sheet:
              </p>

              <div className="bg-navy-950/90 rounded-xl p-4 border border-white/10 space-y-2.5 text-xs font-mono">
                <div className="flex justify-between">
                  <span className="text-slate-400">Spreadsheet:</span>
                  <span className="text-white font-bold">{sheetMeta.title}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Target Tab:</span>
                  <span className="text-emerald-300 font-bold">
                    {currentTabObj.title}
                  </span>
                </div>
                <div className="h-px bg-white/10 my-1" />
                <div className="flex justify-between">
                  <span className="text-slate-400">Arrivals (استلام):</span>
                  <span className="text-cyan-300 font-bold">
                    {arrivals.length} flight rows ({arrivalPax} pax)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Departures (مغادرة + Col K Out Timing):</span>
                  <span className="text-rose-300 font-bold">
                    {departures.length} flight rows ({departurePax} pax)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Subvenue (Karbala → Najaf):</span>
                  <span className="text-indigo-300 font-bold">
                    {subvenue.karbalaToNajaf} pax
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Subvenue (Najaf → Karbala):</span>
                  <span className="text-purple-300 font-bold">
                    {subvenue.najafToKarbala} pax
                  </span>
                </div>
              </div>

              {warnings.length > 0 && (
                <div className="p-3 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs flex items-center gap-2">
                  <AlertTriangle size={15} className="shrink-0 text-amber-400" />
                  <span>
                    Note: {warnings.length} flight{warnings.length > 1 ? 's' : ''} still
                    have unresolved time warnings.
                  </span>
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-navy-950/80 border-t border-white/10 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="px-4 py-2 rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:text-white hover:bg-white/10 text-xs font-semibold transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteConfirmedPush}
                className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors flex items-center gap-2 shadow-lg"
              >
                <FileSpreadsheet size={15} />
                <span>Confirm & Push to Google Sheet</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: rgba(0, 0, 0, 0.15);
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.15);
          border-radius: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: rgba(255, 255, 255, 0.3);
        }
        input[type=number]::-webkit-inner-spin-button, 
        input[type=number]::-webkit-outer-spin-button { 
          -webkit-appearance: none; 
          margin: 0; 
        }
        input[type=number] {
          -moz-appearance: textfield;
        }
      `}</style>
    </div>
  );
};