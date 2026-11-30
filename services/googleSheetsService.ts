import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';
import { TransformedData, calculateOutTime } from '../types';

export const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
SCOPES.forEach((scope) => provider.addScope(scope));

let isSigningIn = false;
// In-memory access token cache (never stored in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        if (onAuthFailure) onAuthFailure();
      }
    } else {
      cachedAccessToken = null;
      if (onAuthFailure) onAuthFailure();
    }
  });
};

export const googleSignIn = async (): Promise<{
  user: User;
  accessToken: string;
} | null> => {
  try {
    isSigningIn = true;
    provider.setCustomParameters({ prompt: 'consent' });
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to obtain Google Sheets access token.');
    }

    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (error: any) {
    console.error('Google Sign-In error:', error);
    throw error;
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const logout = async () => {
  await auth.signOut();
  cachedAccessToken = null;
};

export const extractSpreadsheetId = (input: string): string => {
  const trimmed = (input || '').trim();
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match) return match[1];
  return trimmed;
};

export interface SheetTabInfo {
  sheetId: number;
  title: string;
}

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  title: string;
  sheets: SheetTabInfo[];
}

export const fetchSpreadsheetMetadata = async (
  rawInput: string
): Promise<SpreadsheetMetadata> => {
  const token = await getAccessToken();
  if (!token) {
    throw new Error('AUTH_REQUIRED');
  }

  const spreadsheetId = extractSpreadsheetId(rawInput);
  if (!spreadsheetId) {
    throw new Error('Please enter a valid Google Sheet URL or ID.');
  }

  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=spreadsheetId,properties.title,sheets.properties`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  if (res.status === 401 || res.status === 403) {
    if (res.status === 401) cachedAccessToken = null;
    const errData = await res.json().catch(() => ({}));
    throw new Error(
      errData?.error?.message ||
        'Permission denied. Make sure your Google account has editor access to this spreadsheet.'
    );
  }

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(
      errData?.error?.message || 'Could not load Google Sheet metadata.'
    );
  }

  const json = await res.json();
  const sheets: SheetTabInfo[] = (json.sheets || []).map((s: any) => ({
    sheetId: s.properties?.sheetId ?? 0,
    title: s.properties?.title ?? 'DATA',
  }));

  return {
    spreadsheetId: json.spreadsheetId || spreadsheetId,
    title: json.properties?.title || 'KARBALA DAILY BARNAMAJ',
    sheets,
  };
};

export interface SyncResult {
  updatedRange: string;
  mode: 'data_table_append';
  spreadsheetUrl: string;
  spreadsheetTitle: string;
  sheetTabTitle: string;
  rowsWritten: number;
}

/** Name of the flat database tab that the Daily tab's formulas read from. */
export const DATA_TAB_TITLE = 'DATA';

/** Finds the DATA tab in a spreadsheet's tab list (case/whitespace-insensitive). */
export const findDataTab = (
  sheets: SheetTabInfo[]
): SheetTabInfo | undefined =>
  sheets.find((s) => s.title.trim().toUpperCase() === DATA_TAB_TITLE);

/**
 * Thrown when the DATA tab already holds rows for the date being pushed.
 * Pushing again would duplicate them (and double the subvenue totals on Daily).
 */
export class DuplicateDateError extends Error {
  readonly existingRows: number;
  readonly date: string;
  constructor(date: string, existingRows: number) {
    super(
      `The DATA tab already has ${existingRows} row${
        existingRows === 1 ? '' : 's'
      } for ${date}.`
    );
    this.name = 'DuplicateDateError';
    this.date = date;
    this.existingRows = existingRows;
  }
}

/**
 * Normalises the processing date to the "dd-mm-yyyy" text format used in DATA
 * column A, which the Daily tab's formulas match against exactly.
 * Accepts dd-mm-yyyy, d/m/yyyy, dd.mm.yyyy and yyyy-mm-dd.
 */
export const normalizeProcessingDate = (raw: string): string => {
  const trimmed = (raw || '').trim();
  let day: number, month: number, year: number;

  const iso = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  const dmy = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (iso) {
    [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  } else if (dmy) {
    [day, month, year] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  } else {
    throw new Error(
      `"${trimmed || '(empty)'}" is not a valid date. Set the date to dd-mm-yyyy (e.g. 01-12-2026) before pushing.`
    );
  }

  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(
      `"${trimmed}" is not a real calendar date. Set the date to dd-mm-yyyy (e.g. 01-12-2026) before pushing.`
    );
  }

  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(day)}-${pad(month)}-${year}`;
};

/** Turns a DATA column A cell (text or a stray serial date) into dd-mm-yyyy for comparison. */
const dataCellToDateKey = (cell: unknown): string => {
  if (typeof cell === 'number') {
    // Google Sheets serial date (days since 1899-12-30)
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(cell) * 86400000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getUTCDate())}-${pad(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`;
  }
  const text = String(cell ?? '').trim();
  try {
    return normalizeProcessingDate(text);
  } catch {
    return text;
  }
};

const authHeaders = (token: string) => ({
  Authorization: `Bearer ${token}`,
  'Content-Type': 'application/json',
});

const sheetsApiError = async (res: Response, fallback: string) => {
  if (res.status === 401) {
    cachedAccessToken = null;
    return new Error('AUTH_REQUIRED');
  }
  const err = await res.json().catch(() => ({}));
  if (res.status === 403) {
    return new Error(
      err?.error?.message ||
        'Permission denied. Your Google account needs editor access to this spreadsheet.'
    );
  }
  return new Error(err?.error?.message || fallback);
};

/**
 * Pushes the transformed Karbala Daily Barnamaj data to the DATA tab.
 *
 * The DATA tab is a flat table (columns A–K):
 *   A Processing_Date (text dd-mm-yyyy) | B Type | C Group_Name | D Pax | E Route
 *   F Flight | G Time | H Vehicle | I Tags | J Tour_IDs | K Out Timing (departures only)
 *
 * The Daily tab is built entirely from formulas that FILTER/SUM the DATA tab by
 * date, so this function only ever appends rows to DATA and never writes to the
 * Daily tab (writing there would overwrite those formulas).
 *
 * Values are sent with valueInputOption=RAW so dates and times stay as text,
 * exactly like the existing rows; USER_ENTERED would let Sheets reinterpret
 * "01-12-2026" as 12 January in a US-locale spreadsheet.
 */
export const pushBarnamajToSheet = async (
  rawSpreadsheetInput: string,
  spreadsheetTitle: string,
  dataTab: SheetTabInfo,
  data: TransformedData,
  options: { allowDuplicateDate?: boolean } = {}
): Promise<SyncResult> => {
  const token = await getAccessToken();
  if (!token) {
    throw new Error('AUTH_REQUIRED');
  }

  if (dataTab.title.trim().toUpperCase() !== DATA_TAB_TITLE) {
    throw new Error(
      `Pushes must go to the "${DATA_TAB_TITLE}" tab; the Daily tab fills itself from it.`
    );
  }

  const processingDate = normalizeProcessingDate(data.processingDate);
  const spreadsheetId = extractSpreadsheetId(rawSpreadsheetInput);
  const escapedTab = `'${dataTab.title.replace(/'/g, "''")}'`;
  const baseUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}`;

  // Read the whole A:K table (no row cap) to find the last used row and existing dates.
  const getRes = await fetch(
    `${baseUrl}/values/${encodeURIComponent(
      `${escapedTab}!A:K`
    )}?valueRenderOption=UNFORMATTED_VALUE`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!getRes.ok) {
    throw await sheetsApiError(getRes, 'Failed to read the DATA tab.');
  }
  const rows: unknown[][] = (await getRes.json()).values || [];

  const existingForDate = rows
    .slice(1)
    .filter((r) => dataCellToDateKey(r?.[0]) === processingDate).length;
  if (existingForDate > 0 && !options.allowDuplicateDate) {
    throw new DuplicateDateError(processingDate, existingForDate);
  }

  const newRows: (string | number)[][] = [];
  if (rows.length === 0) {
    newRows.push([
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
    ]);
  }

  // Type / route labels must match the Daily tab formulas exactly.
  (data.arrivals || []).forEach((r) => {
    newRows.push([
      processingDate,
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

  (data.departures || []).forEach((r) => {
    const outTiming =
      (r.outTime && r.outTime.trim()) || calculateOutTime(r.time, r.route);
    newRows.push([
      processingDate,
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

  newRows.push([
    processingDate,
    'Subvenue',
    'Karbala to Najaf',
    Number(data.subvenue?.karbalaToNajaf) || 0,
    'Karbala to Najaf',
    '', '', '', '', '', '',
  ]);
  newRows.push([
    processingDate,
    'Subvenue',
    'Najaf to Karbala',
    Number(data.subvenue?.najafToKarbala) || 0,
    'Najaf to Karbala',
    '', '', '', '', '', '',
  ]);

  // Anchor the append on the last non-empty row so new rows land directly below it
  // (blank gaps higher up are left alone). INSERT_ROWS grows the grid if needed.
  let lastFilledRowIdx = -1;
  for (let i = rows.length - 1; i >= 0; i--) {
    if ((rows[i] || []).some((c) => c !== undefined && String(c).trim() !== '')) {
      lastFilledRowIdx = i;
      break;
    }
  }
  const anchorRow = Math.max(1, lastFilledRowIdx + 1);
  const anchorRange = `${escapedTab}!A${anchorRow}:K${anchorRow}`;

  const appendRes = await fetch(
    `${baseUrl}/values/${encodeURIComponent(
      anchorRange
    )}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ majorDimension: 'ROWS', values: newRows }),
    }
  );
  if (!appendRes.ok) {
    throw await sheetsApiError(appendRes, 'Failed to write rows to the DATA tab.');
  }
  const appendJson = await appendRes.json();
  const updatedRange: string =
    appendJson?.updates?.updatedRange || `${dataTab.title}!A?:K?`;

  return {
    updatedRange,
    mode: 'data_table_append',
    spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit#gid=${dataTab.sheetId}`,
    spreadsheetTitle,
    sheetTabTitle: dataTab.title,
    rowsWritten: appendJson?.updates?.updatedRows ?? newRows.length,
  };
};
