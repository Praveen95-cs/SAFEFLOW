import type {
  AnalyticsOverview,
  Call,
  CallCreatePayload,
  CallReport,
  EventIngestPayload,
  EventIngestResponse,
  HealthResponse,
  HumanReview,
  HumanReviewCreatePayload,
  InvariantDefinition,
  Policy,
  PolicyCreatePayload,
  SafetyDecision,
  SimulatedInterventionResponse,
} from "../types/safeflow";

const BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) || "";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const errBody = (await response.json()) as { detail?: unknown };
      if (typeof errBody.detail === "string") {
        detail = errBody.detail;
      } else if (errBody.detail !== undefined) {
        detail = JSON.stringify(errBody.detail);
      }
    } catch {
      // Preserve status fallback when body is non-JSON.
    }
    throw new ApiError(response.status, detail);
  }

  return (await response.json()) as T;
}

export const apiClient = {
  getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>("/health");
  },

  getAnalyticsOverview(): Promise<AnalyticsOverview> {
    return requestJson<AnalyticsOverview>("/api/v1/analytics/overview");
  },

  listInvariants(): Promise<InvariantDefinition[]> {
    return requestJson<InvariantDefinition[]>("/api/v1/invariants");
  },

  listPolicies(): Promise<Policy[]> {
    return requestJson<Policy[]>("/api/v1/policies");
  },

  createPolicy(payload: PolicyCreatePayload): Promise<Policy> {
    return requestJson<Policy>("/api/v1/policies", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  listCalls(): Promise<Call[]> {
    return requestJson<Call[]>("/api/v1/calls");
  },

  createCall(payload: CallCreatePayload): Promise<Call> {
    return requestJson<Call>("/api/v1/calls", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getCallReport(callId: string): Promise<CallReport> {
    return requestJson<CallReport>(`/api/v1/calls/${callId}/report`);
  },

  ingestEvent(callId: string, payload: EventIngestPayload): Promise<EventIngestResponse> {
    return requestJson<EventIngestResponse>(`/api/v1/calls/${callId}/events`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  analyzeCall(callId: string): Promise<SafetyDecision> {
    return requestJson<SafetyDecision>(`/api/v1/calls/${callId}/analyze`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  },

  submitHumanReview(callId: string, payload: HumanReviewCreatePayload): Promise<HumanReview> {
    return requestJson<HumanReview>(`/api/v1/calls/${callId}/reviews`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  simulateIntervention(callId: string): Promise<SimulatedInterventionResponse> {
    return requestJson<SimulatedInterventionResponse>(`/api/v1/calls/${callId}/intervene`, {
      method: "POST",
      body: JSON.stringify({ triggered_by: "ops-console" }),
    });
  },

  fetchSseSnapshot(callId: string): Promise<CallReport> {
    return new Promise((resolve, reject) => {
      const source = new EventSource(`${BASE_URL}/api/v1/calls/${callId}/stream`);
      source.addEventListener("call_snapshot", (evt) => {
        try {
          const parsed = JSON.parse((evt as MessageEvent<string>).data) as CallReport;
          source.close();
          resolve(parsed);
        } catch (err) {
          source.close();
          reject(err);
        }
      });
      source.onerror = () => {
        source.close();
        reject(new Error("SSE stream connection failed"));
      };
    });
  },
};
