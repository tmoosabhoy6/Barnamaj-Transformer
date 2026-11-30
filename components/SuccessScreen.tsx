import React from 'react';
import { motion } from 'framer-motion';
import {
  CheckCircle2,
  ArrowRight,
  CalendarCheck,
  FileSpreadsheet,
  ExternalLink,
} from 'lucide-react';
import { SyncResult } from '../services/googleSheetsService';

interface SuccessScreenProps {
  date: string;
  syncResult: SyncResult | null;
  onReset: () => void;
}

export const SuccessScreen: React.FC<SuccessScreenProps> = ({
  date,
  syncResult,
  onReset,
}) => {
  return (
    <motion.div
      initial={{ scale: 0.95, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      exit={{ scale: 1.05, opacity: 0 }}
      className="flex flex-col items-center justify-center py-16 px-4 text-center"
    >
      <div className="relative mb-8">
        <div className="absolute inset-0 bg-emerald-500 rounded-full blur-[50px] opacity-20 animate-pulse"></div>
        <div className="relative bg-navy-800 p-7 rounded-full shadow-[0_0_50px_rgba(16,185,129,0.2)] ring-1 ring-white/10">
          <CheckCircle2
            size={72}
            className="text-emerald-400 drop-shadow-[0_0_10px_rgba(52,211,153,0.5)]"
          />
        </div>
      </div>

      <h2 className="text-4xl md:text-5xl font-bold text-white mb-5 tracking-tight">
        Google Sheet Updated
      </h2>

      <div className="bg-navy-900/90 border border-white/10 p-6 rounded-2xl shadow-xl max-w-lg w-full mx-auto mb-8 space-y-4">
        <div className="flex items-center justify-center gap-2.5 text-slate-400">
          <CalendarCheck size={18} className="text-emerald-400" />
          <span className="uppercase text-xs font-bold tracking-widest">
            Processing Date
          </span>
        </div>
        <p className="text-3xl font-mono font-bold text-emerald-400">{date}</p>
        <p className="text-slate-300 text-sm font-medium">
          Success. {date}&apos;s data has been pushed to the{' '}
          <strong className="text-white">
            {syncResult?.spreadsheetTitle || 'Karbala Daily Barnamaj'}
          </strong>{' '}
          Google Sheet.
        </p>

        {syncResult && (
          <div className="pt-3 border-t border-white/10 flex flex-col items-center gap-2 text-xs text-slate-400 font-mono">
            <div>
              Tab: <span className="text-emerald-300">{syncResult.sheetTabTitle}</span> ·
              Range: <span className="text-cyan-300">{syncResult.updatedRange}</span>
            </div>
            <a
              href={syncResult.spreadsheetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25 font-sans font-semibold transition-colors"
            >
              <FileSpreadsheet size={15} />
              <span>Open Google Sheet</span>
              <ExternalLink size={13} />
            </a>
          </div>
        )}
      </div>

      <button
        onClick={onReset}
        className="group relative inline-flex items-center gap-3 px-9 py-3.5 bg-white text-navy-950 rounded-xl font-bold text-base transition-all hover:bg-cyan-50 shadow-lg"
      >
        <span>Process Next Day</span>
        <ArrowRight
          size={18}
          className="group-hover:translate-x-1 transition-transform"
        />
      </button>
    </motion.div>
  );
};