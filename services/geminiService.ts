import { TransformedData } from "../types";

export const processERPData = async (rawData: string): Promise<TransformedData> => {
  const response = await fetch("/api/process-erp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ rawData }),
  });

  const text = await response.text();
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Server returned an unexpected response format. Please try again.");
  }

  if (!response.ok) {
    throw new Error(parsed?.error || "Failed to process ERP data.");
  }

  return parsed as TransformedData;
};

export const resolveFlightTimes = async (
  requests: { flight: string; type: 'arrival' | 'departure'; route?: string }[],
  date: string
): Promise<Record<string, string>> => {
  try {
    const response = await fetch("/api/resolve-flights", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        date,
        flights: requests,
      }),
    });

    const text = await response.text();
    if (!response.ok || !text) {
      return {};
    }

    const data = JSON.parse(text);
    return data?.resolved || {};
  } catch (error) {
    console.error("Error resolving flight times:", error);
    return {};
  }
};