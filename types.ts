export interface TransformedData {
  arrivals: TransportRecord[];
  departures: TransportRecord[];
  subvenue: SubvenueRecord;
  processingDate: string; // The date of the data (e.g., "09-12-2025")
}

export interface TransportRecord {
  tourCodes: string; // The extracted numeric tour IDs (e.g. "7536")
  tourId: string; // The Group Name (e.g. "NAJMI/ HAKIMI")
  pax: number;
  route: string; // "BA" or "NA"
  flight: string;
  time: string;
  outTime?: string; // Calculated Out Timing for Departures only (-7h for BA, -6h for NA)
  tags?: string;
  notes?: string;
}

/**
 * Calculates the Departure Out Timing based on Flight Time and Airport Route:
 * - Baghdad Airport ("BA"): 7 hours before flight time
 * - Najaf Airport ("NA"): 6 hours before flight time
 */
export function calculateOutTime(flightTime: string, route: string): string {
  const trimmed = (flightTime || '').trim();
  if (!trimmed || trimmed.toLowerCase().includes('check')) return '';
  if (trimmed.toUpperCase() === 'NA') return ' NA';

  let hours24 = -1;
  let minutes = 0;

  const ampmMatch = trimmed.match(/\b(\d{1,2})[:.](\d{2})\s*(AM|PM|a\.m\.|p\.m\.)\b/i);
  if (ampmMatch) {
    const h = parseInt(ampmMatch[1], 10);
    minutes = parseInt(ampmMatch[2], 10);
    const isPm = ampmMatch[3].toUpperCase().startsWith('P');
    if (h < 1 || h > 12 || minutes < 0 || minutes > 59) return '';
    if (h === 12) {
      hours24 = isPm ? 12 : 0;
    } else {
      hours24 = isPm ? h + 12 : h;
    }
  } else {
    const twentyFourMatch = trimmed.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
    if (twentyFourMatch) {
      hours24 = parseInt(twentyFourMatch[1], 10);
      minutes = parseInt(twentyFourMatch[2], 10);
    }
  }

  if (hours24 === -1) return '';

  const cleanRoute = (route || '').trim().toUpperCase();
  const hoursBefore =
    cleanRoute === 'BA' || cleanRoute.includes('BAGHDAD') ? 7 : 6;

  const totalMinutes =
    (hours24 * 60 + minutes - hoursBefore * 60 + 24 * 60) % (24 * 60);
  const outHours24 = Math.floor(totalMinutes / 60);
  const outMinutes = totalMinutes % 60;

  const period = outHours24 >= 12 ? 'PM' : 'AM';
  let outHours12 = outHours24 % 12;
  if (outHours12 === 0) outHours12 = 12;

  const hh = String(outHours12).padStart(2, '0');
  const mm = String(outMinutes).padStart(2, '0');
  return `${hh}:${mm} ${period}`;
}

export interface SubvenueRecord {
  karbalaToNajaf: number;
  najafToKarbala: number;
}

export interface WebhookResponse {
  success: boolean;
  message: string;
}

export enum AppState {
  IDLE = 'IDLE',
  PROCESSING = 'PROCESSING',
  REVIEW = 'REVIEW',
  SENDING = 'SENDING',
  SUCCESS = 'SUCCESS',
  ERROR = 'ERROR'
}