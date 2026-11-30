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
  mode: 'data_table_append' | 'updated_existing' | 'appended_block';
  spreadsheetUrl: string;
  spreadsheetTitle: string;
  sheetTabTitle: string;
  rowsWritten: number;
}

/**
 * Inspects existing rows in the DATA tab to match any existing n8n conventions
 * for Type ("Arrival" / "Departure" / "Subvenue") and Subvenue Group_Name / Route fields.
 */
function detectDataTabConventions(rows: string[][]) {
  let arrivalType = 'Arrival';
  let departureType = 'Departure';
  let subvenueK2NTemplate = {
    type: 'Subvenue',
    groupName: 'Karbala to Najaf',
    route: 'Karbala to Najaf',
  };
  let subvenueN2KTemplate = {
    type: 'Subvenue',
    groupName: 'Najaf to Karbala',
    route: 'Najaf to Karbala',
  };

  for (let i = rows.length - 1; i >= 1; i--) {
    const r = rows[i] || [];
    const colB = (r[1] || '').trim();
    const colC = (r[2] || '').trim();
    const colE = (r[4] || '').trim();
    if (!colB && !colC && !colE) continue;

    if (/^arrivals?$/i.test(colB)) {
      arrivalType = colB;
    } else if (/^departures?$/i.test(colB)) {
      departureType = colB;
    } else if (
      /subvenue/i.test(colB) ||
      /karbala.*najaf/i.test(colB) ||
      /karbala.*najaf/i.test(colC) ||
      /karbala.*najaf/i.test(colE)
    ) {
      const combined = `${colB} ${colC} ${colE}`;
      if (/karbala\s*(to|-|->)\s*najaf/i.test(combined)) {
        subvenueK2NTemplate = {
          type: colB || 'Subvenue',
          groupName: colC,
          route: colE,
        };
      } else if (/najaf\s*(to|-|->)\s*karbala/i.test(combined)) {
        subvenueN2KTemplate = {
          type: colB || 'Subvenue',
          groupName: colC,
          route: colE,
        };
      }
    }
  }

  return {
    arrivalType,
    departureType,
    subvenueK2NTemplate,
    subvenueN2KTemplate,
  };
}

/**
 * Pushes the transformed Karbala Daily Barnamaj data to the selected Google Sheet tab.
 *
 * 1. Primary Mode — "DATA" Tab (Flat Database Table):
 *    Matches the exact 11-column schema in KARBALA DAILY BARNAMAJ -> DATA:
 *      Col A: Processing_Date
 *      Col B: Type (Arrival / Departure / Subvenue)
 *      Col C: Group_Name (tourId)
 *      Col D: Pax
 *      Col E: Route (BA / NA / Subvenue direction)
 *      Col F: Flight
 *      Col G: Time
 *      Col H: Vehicle
 *      Col I: Tags
 *      Col J: Tour_IDs (tourCodes)
 *      Col K: Out Timing (Calculated ONLY for Departures: -7h for BA, -6h for NA)
 *    Finds the first empty row right after the last populated row and writes
 *    all Arrival, Departure, and Subvenue records directly into Columns A–K.
 *
 * 2. Secondary Mode — "Daily" / "Template" Tab:
 *    If the user selects a visual Barnamaj tab containing "استلام", "مغادرة", and "SUBVENUE",
 *    it updates those sections directly.
 */
export const pushBarnamajToSheet = async (
  rawSpreadsheetInput: string,
  spreadsheetTitle: string,
  sheetTitle: string,
  sheetId: number,
  data: TransformedData,
  writeMode: 'auto' | 'data_table' | 'update_tab' | 'append_block' = 'auto'
): Promise<SyncResult> => {
  const token = await getAccessToken();
  if (!token) {
    throw new Error('AUTH_REQUIRED');
  }

  const spreadsheetId = extractSpreadsheetId(rawSpreadsheetInput);
  const escapedTab = /[^a-zA-Z0-9_]/.test(sheetTitle)
    ? `'${sheetTitle.replace(/'/g, "''")}'`
    : sheetTitle;

  // Read existing sheet values (Columns A through K) to inspect headers and find the exact next row
  const getRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${escapedTab}!A1:K5000`)}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (getRes.status === 401) {
    cachedAccessToken = null;
    throw new Error('AUTH_REQUIRED');
  }

  if (!getRes.ok) {
    const err = await getRes.json().catch(() => ({}));
    throw new Error(
      err?.error?.message || 'Failed to read existing Google Sheet rows.'
    );
  }

  const getJson = await getRes.json();
  const rows: string[][] = getJson.values || [];

  const firstRowText = (rows[0] || []).join(' ').toLowerCase();
  const isDataTabSchema =
    writeMode === 'data_table' ||
    sheetTitle.trim().toUpperCase() === 'DATA' ||
    firstRowText.includes('processing_date') ||
    firstRowText.includes('group_name') ||
    firstRowText.includes('tour_ids');

  // --- MODE 1: Flat Database Table ("DATA" Tab: Columns A–K, with Col K = Out Timing for Departures) ---
  if (isDataTabSchema && writeMode !== 'update_tab' && writeMode !== 'append_block') {
    const conventions = detectDataTabConventions(rows);

    const newRows: any[][] = [];

    // If the sheet is completely empty, write the 11-column header row first (A–K)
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

    // 1. Arrivals rows (Col K is empty — Out Timing only applies to Departures)
    (data.arrivals || []).forEach((r) => {
      newRows.push([
        data.processingDate,
        conventions.arrivalType,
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

    // 2. Departures rows (Col K = Out Timing: 7h before flight time for BA, 6h before for NA)
    (data.departures || []).forEach((r) => {
      const outTiming =
        (r.outTime && r.outTime.trim()) || calculateOutTime(r.time, r.route);
      newRows.push([
        data.processingDate,
        conventions.departureType,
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

    // 3. Subvenue rows (Karbala -> Najaf and Najaf -> Karbala; Col K is empty)
    newRows.push([
      data.processingDate,
      conventions.subvenueK2NTemplate.type,
      conventions.subvenueK2NTemplate.groupName,
      Number(data.subvenue?.karbalaToNajaf) || 0,
      conventions.subvenueK2NTemplate.route,
      '',
      '',
      '',
      '',
      '',
      '',
    ]);

    newRows.push([
      data.processingDate,
      conventions.subvenueN2KTemplate.type,
      conventions.subvenueN2KTemplate.groupName,
      Number(data.subvenue?.najafToKarbala) || 0,
      conventions.subvenueN2KTemplate.route,
      '',
      '',
      '',
      '',
      '',
      '',
    ]);

    // Find the last non-empty row in A..K so we write directly into the first blank row
    let lastFilledRowIdx = -1;
    for (let i = rows.length - 1; i >= 0; i--) {
      const rowCells = rows[i] || [];
      const hasContent = rowCells.some(
        (cell) => cell !== undefined && String(cell).trim() !== ''
      );
      if (hasContent) {
        lastFilledRowIdx = i;
        break;
      }
    }

    const startRow1Based = lastFilledRowIdx + 2; // 1-based row right after lastFilledRowIdx
    const endRow1Based = startRow1Based + newRows.length - 1;
    const targetRange = `${escapedTab}!A${startRow1Based}:K${endRow1Based}`;

    const putRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(targetRange)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          range: targetRange,
          majorDimension: 'ROWS',
          values: newRows,
        }),
      }
    );

    if (!putRes.ok) {
      const err = await putRes.json().catch(() => ({}));
      throw new Error(
        err?.error?.message || 'Failed to write rows to the DATA tab.'
      );
    }

    return {
      updatedRange: `${sheetTitle}!A${startRow1Based}:K${endRow1Based}`,
      mode: 'data_table_append',
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit#gid=${sheetId}`,
      spreadsheetTitle,
      sheetTabTitle: sheetTitle,
      rowsWritten: newRows.length,
    };
  }

  // --- MODE 2: Visual Barnamaj Tab ("Daily" / "Template" with استلام, مغادرة, SUBVENUE) ---
  let istilamRowIdx = -1;
  let mughadaraRowIdx = -1;
  let subvenueRowIdx = -1;

  for (let i = rows.length - 1; i >= 0; i--) {
    const rowText = (rows[i] || []).join(' ');
    if (subvenueRowIdx === -1 && /\bSUBVENUE\b/i.test(rowText)) {
      subvenueRowIdx = i;
    } else if (
      subvenueRowIdx !== -1 &&
      mughadaraRowIdx === -1 &&
      rowText.includes('مغادرة')
    ) {
      mughadaraRowIdx = i;
    } else if (
      mughadaraRowIdx !== -1 &&
      istilamRowIdx === -1 &&
      rowText.includes('استلام')
    ) {
      istilamRowIdx = i;
      break;
    }
  }

  const hasTemplateStructure =
    istilamRowIdx !== -1 && mughadaraRowIdx !== -1 && subvenueRowIdx !== -1;

  if (hasTemplateStructure && writeMode !== 'append_block') {
    const origSubvenueRowIdx = subvenueRowIdx;
    const arrHeaderRowIdx = istilamRowIdx + 1;
    const arrStartRowIdx = arrHeaderRowIdx + 1;
    const availableArrSlots = Math.max(0, mughadaraRowIdx - 1 - arrStartRowIdx);
    const neededArrRows = Math.max(1, data.arrivals.length);
    const extraArrRowsToInsert = Math.max(0, neededArrRows - availableArrSlots);

    if (extraArrRowsToInsert > 0) {
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}:batchUpdate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            requests: [
              {
                insertDimension: {
                  range: {
                    sheetId,
                    dimension: 'ROWS',
                    startIndex: mughadaraRowIdx - 1,
                    endIndex: mughadaraRowIdx - 1 + extraArrRowsToInsert,
                  },
                  inheritFromBefore: true,
                },
              },
            ],
          }),
        }
      );
      mughadaraRowIdx += extraArrRowsToInsert;
      subvenueRowIdx += extraArrRowsToInsert;
    }

    const depHeaderRowIdx = mughadaraRowIdx + 1;
    const depStartRowIdx = depHeaderRowIdx + 1;
    const availableDepSlots = Math.max(0, subvenueRowIdx - 1 - depStartRowIdx);
    const neededDepRows = Math.max(1, data.departures.length);
    const extraDepRowsToInsert = Math.max(0, neededDepRows - availableDepSlots);

    if (extraDepRowsToInsert > 0) {
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}:batchUpdate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            requests: [
              {
                insertDimension: {
                  range: {
                    sheetId,
                    dimension: 'ROWS',
                    startIndex: subvenueRowIdx - 1,
                    endIndex: subvenueRowIdx - 1 + extraDepRowsToInsert,
                  },
                  inheritFromBefore: true,
                },
              },
            ],
          }),
        }
      );
      subvenueRowIdx += extraDepRowsToInsert;
    }

    const foundIstilamCol = (rows[istilamRowIdx] || []).findIndex(
      (c) => c && c.includes('استلام')
    );
    const istilamColLetter = String.fromCharCode(
      65 + (foundIstilamCol >= 0 ? foundIstilamCol : 1)
    );

    const subvenueHeaderCells = rows[origSubvenueRowIdx] || [];
    const subRow1 = rows[origSubvenueRowIdx + 1] || [];
    const subRow2 = rows[origSubvenueRowIdx + 2] || [];

    let subvenueValColIdx = subRow1.findIndex(
      (c) => c !== undefined && String(c).trim() !== ''
    );
    if (subvenueValColIdx === -1) {
      subvenueValColIdx = subRow2.findIndex(
        (c) => c !== undefined && String(c).trim() !== ''
      );
    }
    if (subvenueValColIdx === -1) {
      const headerCol = subvenueHeaderCells.findIndex((c) =>
        /\bSUBVENUE\b/i.test(String(c || ''))
      );
      subvenueValColIdx = headerCol > 0 ? headerCol : 4;
    }
    const subvenueColLetter = String.fromCharCode(65 + subvenueValColIdx);

    const valueUpdates: { range: string; values: any[][] }[] = [];

    valueUpdates.push({
      range: `${escapedTab}!${istilamColLetter}${istilamRowIdx + 1}`,
      values: [[`استلام ${data.processingDate}`]],
    });

    const totalArrWriteRows = Math.max(availableArrSlots, data.arrivals.length, 1);
    const arrLeft: any[][] = [];
    const arrTime: any[][] = [];

    for (let i = 0; i < totalArrWriteRows; i++) {
      const r = data.arrivals[i];
      if (r) {
        arrLeft.push([r.tourCodes, r.tourId, r.pax, r.route, r.flight]);
        arrTime.push([r.time]);
      } else {
        arrLeft.push(['', '', '', '', '']);
        arrTime.push(['']);
      }
    }

    valueUpdates.push({
      range: `${escapedTab}!A${arrStartRowIdx + 1}:E${
        arrStartRowIdx + totalArrWriteRows
      }`,
      values: arrLeft,
    });
    valueUpdates.push({
      range: `${escapedTab}!G${arrStartRowIdx + 1}:G${
        arrStartRowIdx + totalArrWriteRows
      }`,
      values: arrTime,
    });

    const totalDepWriteRows = Math.max(
      availableDepSlots,
      data.departures.length,
      1
    );
    const depLeft: any[][] = [];
    const depTime: any[][] = [];

    for (let i = 0; i < totalDepWriteRows; i++) {
      const r = data.departures[i];
      if (r) {
        depLeft.push([r.tourCodes, r.tourId, r.pax, r.route, r.flight]);
        depTime.push([r.time]);
      } else {
        depLeft.push(['', '', '', '', '']);
        depTime.push(['']);
      }
    }

    valueUpdates.push({
      range: `${escapedTab}!A${depStartRowIdx + 1}:E${
        depStartRowIdx + totalDepWriteRows
      }`,
      values: depLeft,
    });
    valueUpdates.push({
      range: `${escapedTab}!G${depStartRowIdx + 1}:G${
        depStartRowIdx + totalDepWriteRows
      }`,
      values: depTime,
    });

    valueUpdates.push({
      range: `${escapedTab}!${subvenueColLetter}${
        subvenueRowIdx + 2
      }:${subvenueColLetter}${subvenueRowIdx + 3}`,
      values: [[data.subvenue.karbalaToNajaf], [data.subvenue.najafToKarbala]],
    });

    const batchValuesRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          valueInputOption: 'USER_ENTERED',
          data: valueUpdates,
        }),
      }
    );

    if (!batchValuesRes.ok) {
      const err = await batchValuesRes.json().catch(() => ({}));
      throw new Error(
        err?.error?.message || 'Failed to update Google Sheet cells.'
      );
    }

    return {
      updatedRange: `${sheetTitle}!A${istilamRowIdx + 1}:J${subvenueRowIdx + 3}`,
      mode: 'updated_existing',
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit#gid=${sheetId}`,
      spreadsheetTitle,
      sheetTabTitle: sheetTitle,
      rowsWritten: data.arrivals.length + data.departures.length + 2,
    };
  }

  // Fallback: Append a formatted visual Barnamaj block
  const startRowIndex = rows.length === 0 ? 0 : rows.length + 1;
  const startRow1Based = startRowIndex + 1;

  const blockRows: any[][] = [];
  blockRows.push([
    '',
    `استلام ${data.processingDate}`,
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
  ]);
  blockRows.push([
    'Tour ID',
    'GROUP',
    'PAX',
    'ROUTE',
    'FLIGHT',
    'VEHICLE',
    'TIME',
    'QTY',
    'ACCOMODATION',
    'TAGS',
  ]);

  if (data.arrivals.length > 0) {
    data.arrivals.forEach((r) => {
      blockRows.push([
        r.tourCodes,
        r.tourId,
        r.pax,
        r.route,
        r.flight,
        '',
        r.time,
        '',
        '',
        '',
      ]);
    });
  } else {
    blockRows.push(['', '', '', '', '', '', '', '', '', '']);
  }

  blockRows.push(['', '', '', '', '', '', '', '', '', '']);
  blockRows.push(['', 'مغادرة', '', '', '', '', '', '', '', '']);
  blockRows.push([
    'Tour ID',
    'GROUP',
    'PAX',
    'ROUTE',
    'FLIGHT',
    'VEHICLE',
    'TIME',
    'PICKUP TIME(Only for Departures)',
    'QTY',
    'ACCOMODATION',
  ]);

  if (data.departures.length > 0) {
    data.departures.forEach((r) => {
      const outTiming =
        (r.outTime && r.outTime.trim()) || calculateOutTime(r.time, r.route);
      blockRows.push([
        r.tourCodes,
        r.tourId,
        r.pax,
        r.route,
        r.flight,
        '',
        r.time,
        outTiming || '',
        '',
        '',
      ]);
    });
  } else {
    blockRows.push(['', '', '', '', '', '', '', '', '', '']);
  }

  blockRows.push(['', '', '', '', '', '', '', '', '', '']);
  blockRows.push(['', '', '', '', 'SUBVENUE', '', '', '', '', '']);
  blockRows.push([
    '',
    '',
    '',
    '',
    data.subvenue.karbalaToNajaf,
    '',
    '',
    '',
    '',
    '',
  ]);
  blockRows.push([
    '',
    '',
    '',
    '',
    data.subvenue.najafToKarbala,
    '',
    '',
    '',
    '',
    '',
  ]);

  const endRow1Based = startRow1Based + blockRows.length - 1;
  const targetRange = `${escapedTab}!A${startRow1Based}:J${endRow1Based}`;

  const putRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(targetRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        range: targetRange,
        majorDimension: 'ROWS',
        values: blockRows,
      }),
    }
  );

  if (!putRes.ok) {
    const err = await putRes.json().catch(() => ({}));
    throw new Error(
      err?.error?.message || 'Failed to write Barnamaj block to Google Sheet.'
    );
  }

  return {
    updatedRange: targetRange,
    mode: 'appended_block',
    spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit#gid=${sheetId}`,
    spreadsheetTitle,
    sheetTabTitle: sheetTitle,
    rowsWritten: blockRows.length,
  };
};
