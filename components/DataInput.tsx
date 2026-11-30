import React, { useState, useEffect } from 'react';
import { ArrowRight, Zap, Trash2, FileText } from 'lucide-react';

interface DataInputProps {
  onProcess: (data: string) => void;
  isProcessing: boolean;
  initialValue?: string;
}

export const DataInput: React.FC<DataInputProps> = ({
  onProcess,
  isProcessing,
  initialValue = '',
}) => {
  const [input, setInput] = useState(initialValue);

  useEffect(() => {
    if (initialValue) setInput(initialValue);
  }, [initialValue]);

  const lineCount = input ? input.split('\n').filter((l) => l.trim().length > 0).length : 0;

  return (
    <div className="w-full max-w-4xl mx-auto">
      <div className="bg-navy-900/90 rounded-2xl border border-white/10 shadow-2xl overflow-hidden">
        {/* Card Header */}
        <div className="px-6 py-4 bg-navy-950/60 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <FileText size={18} className="text-cyan-400" />
            <span className="text-sm font-semibold text-slate-200">
              Raw ERP Table Input
            </span>
            <span className="text-xs text-slate-500 hidden sm:inline">
              · Paste Arrivals, Departures & Subvenue Transfers directly from the ERP portal
            </span>
          </div>

          {input.length > 0 && (
            <div className="flex items-center gap-4 text-xs text-slate-400 font-mono tabular-nums">
              <span>{lineCount} lines</span>
              <span>·</span>
              <span>{input.length.toLocaleString()} chars</span>
              <button
                type="button"
                onClick={() => setInput('')}
                disabled={isProcessing}
                className="px-2.5 py-1 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-300 hover:bg-rose-500/20 transition-colors flex items-center gap-1.5 font-sans font-medium"
              >
                <Trash2 size={12} />
                Clear
              </button>
            </div>
          )}
        </div>

        {/* Textarea */}
        <div className="p-6">
          <div className="rounded-xl bg-navy-950 border border-white/10 focus-within:border-cyan-500/50 transition-colors overflow-hidden">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={isProcessing}
              placeholder="Paste raw ERP table data here (ARRIVALS, DEPARTURES, SUBVENUE TRANSFERS)..."
              className="w-full h-80 md:h-96 p-5 bg-transparent border-none focus:outline-none resize-none font-mono text-xs md:text-sm text-slate-100 placeholder:text-slate-600 leading-relaxed"
            />
          </div>

          {/* Action Button */}
          <div className="mt-5">
            <button
              type="button"
              onClick={() => input.trim() && onProcess(input)}
              disabled={!input.trim() || isProcessing}
              className={`w-full py-4 px-6 rounded-xl font-bold text-base md:text-lg flex items-center justify-center gap-3 transition-all duration-150 ${
                !input.trim() || isProcessing
                  ? 'bg-navy-800 text-slate-500 border border-white/5 cursor-not-allowed'
                  : 'bg-cyan-600 hover:bg-cyan-500 text-white shadow-lg shadow-cyan-950/50 active:scale-[0.99]'
              }`}
            >
              {isProcessing ? (
                <>
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Processing with Gemini 3.8 Flash...</span>
                </>
              ) : (
                <>
                  <Zap size={20} className={input.trim() ? 'text-amber-300' : ''} />
                  <span>Process Data</span>
                  <ArrowRight size={20} />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};