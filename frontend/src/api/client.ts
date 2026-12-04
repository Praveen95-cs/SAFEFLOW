import type {
  AnalyticsOverview,
  AudioAccessGrant,
  AudioDeleteResponse,
  AudioRecording,
  AudioUploadResponse,
  Call,
  CallCreatePayload,
  CallReport,
  DetailedSystemHealthResponse,
  EventIngestPayload,
  EventIngestResponse,
  GlobalFindingItem,
  HealthResponse,
  HumanReview,
  HumanReviewCreatePayload,
  InvariantDefinition,
  Policy,
  PolicyCreatePayload,
  SafetyDecision,
  SeverityLevel,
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
      // Preserve HTTP status fallback when response is not JSON.
    }
    throw new ApiError(response.status, detail);
  }

  return (await response.json()) as T;
}

export const apiClient = {
  getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>("/health");
  },

  getDetailedHealth(probeLlm = false): Promise<DetailedSystemHealthResponse> {
    return requestJson<DetailedSystemHealthResponse>(
      `/health/detailed?probe_llm=${probeLlm ? "true" : "false"}`,
    );
  },

  getAnalyticsOverview(): Promise<AnalyticsOverview> {
    return requestJson<AnalyticsOverview>("/api/v1/analytics/overview");
  },

  listInvariants(): Promise<InvariantDefinition[]> {
    return requestJson<InvariantDefinition[]>("/api/v1/invariants");
  },

  listFindings(params?: {
    severity?: SeverityLevel;
    verified?: boolean;
  }): Promise<GlobalFindingItem[]> {
    const search = new URLSearchParams();
    if (params?.severity) {
      search.set("severity", params.severity);
    }
    if (params?.verified !== undefined) {
      search.set("verified", String(params.verified));
    }
    const qs = search.toString();
    return requestJson<GlobalFindingItem[]>(`/api/v1/findings${qs ? `?${qs}` : ""}`);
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

  simulateIntervention(
    callId: string,
    triggeredBy = "ops-console",
  ): Promise<SimulatedInterventionResponse> {
    return requestJson<SimulatedInterventionResponse>(`/api/v1/calls/${callId}/intervene`, {
      method: "POST",
      body: JSON.stringify({ triggered_by: triggeredBy }),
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

  listCallAudio(callId: string): Promise<AudioRecording[]> {
    return requestJson<AudioRecording[]>(`/api/v1/calls/${callId}/audio`);
  },

  async uploadCallAudio(
    callId: string,
    file: File,
    options?: {
      autoTranscribe?: boolean;
      ingestEvents?: boolean;
      trainingAuthorized?: boolean;
      operatorId?: string;
      onProgress?: (percent: number) => void;
    },
  ): Promise<AudioUploadResponse> {
    const form = new FormData();
    form.append("file", file);
    form.append("auto_transcribe", String(options?.autoTranscribe ?? true));
    form.append("ingest_events", String(options?.ingestEvents ?? false));
    form.append("training_authorized", String(options?.trainingAuthorized ?? false));
    form.append("upload_source", "manual_upload");

    const uploadUrl = `${BASE_URL}/api/v1/calls/${callId}/audio`;
    const operatorHeader = options?.operatorId || "ops-analyst";

    if (options?.onProgress && typeof XMLHttpRequest !== "undefined") {
      return await new Promise<AudioUploadResponse>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", uploadUrl);
        xhr.setRequestHeader("X-Safeflow-Role", "safety_reviewer");
        xhr.setRequestHeader("X-Safeflow-Operator", operatorHeader);

        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable && evt.total > 0) {
            options.onProgress?.(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
          }
        };

        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              resolve(JSON.parse(xhr.responseText) as AudioUploadResponse);
            } catch {
              reject(new ApiError(xhr.status, "Invalid JSON response from audio upload."));
            }
            return;
          }
          let detail = `HTTP ${xhr.status}`;
          try {
            const errBody = JSON.parse(xhr.responseText) as { detail?: unknown };
            if (typeof errBody.detail === "string") {
              detail = errBody.detail;
            }
          } catch {
            // Keep HTTP status fallback.
          }
          reject(new ApiError(xhr.status, detail));
        };

        xhr.onerror = () => {
          reject(new ApiError(0, "Network error while uploading audio recording."));
        };

        xhr.send(form);
      });
    }

    const response = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        "X-Safeflow-Role": "safety_reviewer",
        "X-Safeflow-Operator": operatorHeader,
      },
      body: form,
    });
    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const errBody = (await response.json()) as { detail?: unknown };
        if (typeof errBody.detail === "string") {
          detail = errBody.detail;
        }
      } catch {
        // Ignore JSON decode errors.
      }
      throw new ApiError(response.status, detail);
    }
    return (await response.json()) as AudioUploadResponse;
  },

  transcribeCallAudio(
    callId: string,
    audioId: string,
    ingestEvents = false,
    operatorId = "ops-analyst",
  ): Promise<AudioUploadResponse> {
    return requestJson<AudioUploadResponse>(
      `/api/v1/calls/${callId}/audio/${audioId}/transcribe`,
      {
        method: "POST",
        headers: {
          "X-Safeflow-Role": "safety_reviewer",
          "X-Safeflow-Operator": operatorId,
        },
        body: JSON.stringify({ ingest_events: ingestEvents }),
      },
    );
  },

  issueAudioAccessGrant(
    callId: string,
    audioId: string,
    operatorId = "ops-analyst",
  ): Promise<AudioAccessGrant> {
    return requestJson<AudioAccessGrant>(
      `/api/v1/calls/${callId}/audio/${audioId}/access-grant`,
      {
        method: "POST",
        headers: {
          "X-Safeflow-Role": "safety_reviewer",
          "X-Safeflow-Operator": operatorId,
        },
      },
    );
  },

  async fetchAuthorizedAudioArrayBuffer(
    callId: string,
    audioId: string,
    operatorId = "ops-analyst",
  ): Promise<{ buffer: ArrayBuffer; contentType: string }> {
    const grant = await this.issueAudioAccessGrant(callId, audioId, operatorId);
    const response = await fetch(`${BASE_URL}${grant.stream_url}`, {
      headers: {
        Authorization: `Bearer ${grant.token}`,
      },
    });
    if (!response.ok) {
      throw new ApiError(response.status, `Unable to stream audio recording (HTTP ${response.status}).`);
    }
    return {
      buffer: await response.arrayBuffer(),
      contentType: response.headers.get("content-type") || "audio/wav",
    };
  },

  deleteCallAudio(
    callId: string,
    audioId: string,
    operatorId = "ops-analyst",
  ): Promise<AudioDeleteResponse> {
    return requestJson<AudioDeleteResponse>(`/api/v1/calls/${callId}/audio/${audioId}`, {
      method: "DELETE",
      headers: {
        "X-Safeflow-Role": "safety_reviewer",
        "X-Safeflow-Operator": operatorId,
      },
    });
  },
};
