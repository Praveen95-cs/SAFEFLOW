import type {
  AgentFinding,
  DecisionCategory,
  EventType,
  ReviewStatus,
} from "../types/safeflow";

export interface NewCallValidationInput {
  externalCallId: string;
  agentName: string;
  channel: string;
}

export interface NewCallValidationErrors {
  externalCallId?: string;
  agentName?: string;
  channel?: string;
}

export function validateNewCallInput(input: NewCallValidationInput): NewCallValidationErrors {
  const errors: NewCallValidationErrors = {};
  const ext = input.externalCallId.trim();
  const agent = input.agentName.trim();
  const chan = input.channel.trim();

  if (!ext) {
    errors.externalCallId = "Call reference ID is required.";
  } else if (ext.length > 128) {
    errors.externalCallId = "Call reference ID must be 128 characters or fewer.";
  }

  if (!agent) {
    errors.agentName = "Voice agent name is required.";
  } else if (agent.length > 128) {
    errors.agentName = "Voice agent name must be 128 characters or fewer.";
  }

  if (!chan) {
    errors.channel = "Channel is required (e.g. voice, webrtc, phone).";
  } else if (chan.length > 64) {
    errors.channel = "Channel must be 64 characters or fewer.";
  }

  return errors;
}

export interface EventTurnValidationInput {
  eventType: EventType;
  transcriptText: string;
  toolName: string;
}

export interface EventTurnValidationErrors {
  transcriptText?: string;
  toolName?: string;
}

export function validateEventTurnInput(
  input: EventTurnValidationInput,
): EventTurnValidationErrors {
  const errors: EventTurnValidationErrors = {};
  const text = input.transcriptText.trim();
  const tool = input.toolName.trim();

  if (input.eventType === "utterance" && !text) {
    errors.transcriptText = "Spoken message text is required for conversation utterances.";
  } else if (text.length > 10000) {
    errors.transcriptText = "Message text must be 10,000 characters or fewer.";
  }

  if (input.eventType === "tool_call" && !tool) {
    errors.toolName = "Tool name is required when recording a tool action (e.g. transfer_funds).";
  } else if (tool.length > 128) {
    errors.toolName = "Tool name must be 128 characters or fewer.";
  }

  return errors;
}

export interface PolicyFormValidationInput {
  name: string;
  version: string;
  description: string;
  reviewFloorPct: string;
  blockFloorPct: string;
}

export interface PolicyFormValidationErrors {
  name?: string;
  version?: string;
  description?: string;
  reviewFloorPct?: string;
  blockFloorPct?: string;
}

const SEMVER_LIKE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

export function validatePolicyFormInput(
  input: PolicyFormValidationInput,
): PolicyFormValidationErrors {
  const errors: PolicyFormValidationErrors = {};
  const name = input.name.trim();
  const version = input.version.trim();

  if (!name) {
    errors.name = "Policy name is required.";
  } else if (name.length > 128) {
    errors.name = "Policy name must be 128 characters or fewer.";
  }

  if (!version) {
    errors.version = "Version is required (e.g. 1.0.0).";
  } else if (!SEMVER_LIKE_RE.test(version)) {
    errors.version = "Version must use letters, digits, dots, underscores, or hyphens (max 32 chars).";
  }

  if (input.description.trim().length > 2000) {
    errors.description = "Description must be 2,000 characters or fewer.";
  }

  const reviewNum = Number(input.reviewFloorPct);
  const blockNum = Number(input.blockFloorPct);

  if (
    input.reviewFloorPct.trim() === "" ||
    Number.isNaN(reviewNum) ||
    reviewNum < 0 ||
    reviewNum > 100
  ) {
    errors.reviewFloorPct = "Review threshold must be between 0 and 100.";
  }

  if (
    input.blockFloorPct.trim() === "" ||
    Number.isNaN(blockNum) ||
    blockNum < 0 ||
    blockNum > 100
  ) {
    errors.blockFloorPct = "Block threshold must be between 0 and 100.";
  }

  if (!errors.reviewFloorPct && !errors.blockFloorPct && reviewNum >= blockNum) {
    errors.blockFloorPct = "Block threshold must be strictly higher than the Review threshold.";
  }

  return errors;
}

export interface HumanReviewValidationInput {
  reviewerId: string;
  status: ReviewStatus;
  resolutionDecision: DecisionCategory | "";
  notes: string;
  findings: Pick<AgentFinding, "verified" | "severity">[];
}

export interface HumanReviewValidationResult {
  errors: {
    reviewerId?: string;
    resolutionDecision?: string;
    notes?: string;
  };
  blockedByInv02: boolean;
  requiresConfirmation: boolean;
}

export function validateHumanReviewInput(
  input: HumanReviewValidationInput,
): HumanReviewValidationResult {
  const errors: HumanReviewValidationResult["errors"] = {};
  const reviewer = input.reviewerId.trim();
  const notes = input.notes.trim();

  if (!reviewer) {
    errors.reviewerId = "Reviewer identifier is required for the immutable audit log.";
  } else if (reviewer.length > 128) {
    errors.reviewerId = "Reviewer identifier must be 128 characters or fewer.";
  }

  if (!notes) {
    errors.notes = "Review rationale is required so future auditors know what was checked.";
  } else if (notes.length > 4000) {
    errors.notes = "Review notes must be 4,000 characters or fewer.";
  }

  const hasVerifiedCritical = input.findings.some(
    (f) => f.verified && f.severity === "critical",
  );
  const blockedByInv02 =
    input.status === "overridden" &&
    input.resolutionDecision === "SAFE" &&
    hasVerifiedCritical;

  if (input.status === "overridden" && !input.resolutionDecision) {
    errors.resolutionDecision = "Select a manual verdict when overriding the automated decision.";
  } else if (blockedByInv02) {
    errors.resolutionDecision =
      "Blocked by INV-02: Calls with verified critical violations cannot be overridden to Safe.";
  }

  const requiresConfirmation =
    input.status === "overridden" || input.status === "escalated";

  return { errors, blockedByInv02, requiresConfirmation };
}

export function validateOperatorIdentity(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) {
    return "Enter a reviewer name or ID to attribute audit actions.";
  }
  if (trimmed.length > 128) {
    return "Reviewer name must be 128 characters or fewer.";
  }
  return null;
}

export function hasValidationErrors(obj: Record<string, string | undefined>): boolean {
  return Object.values(obj).some((v) => Boolean(v));
}
