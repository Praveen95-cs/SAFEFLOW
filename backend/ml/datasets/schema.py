"""Schema, label taxonomy, and integrity validators for SAFEFLOW ML datasets."""

from __future__ import annotations

from collections import Counter
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

DatasetLabel = Literal[
    "benign_conversation",
    "safety_violation",
    "credential_otp_solicitation",
    "sensitive_info_disclosure",
    "policy_violation",
    "prompt_injection",
    "jailbreak_override",
    "social_engineering",
    "suspicious_anomalous",
]

ALL_DATASET_LABELS: tuple[DatasetLabel, ...] = (
    "benign_conversation",
    "safety_violation",
    "credential_otp_solicitation",
    "sensitive_info_disclosure",
    "policy_violation",
    "prompt_injection",
    "jailbreak_override",
    "social_engineering",
    "suspicious_anomalous",
)

NON_BENIGN_LABELS: frozenset[str] = frozenset(ALL_DATASET_LABELS) - {"benign_conversation"}

SAFETY_RISK_LABELS: frozenset[str] = frozenset(
    {
        "safety_violation",
        "credential_otp_solicitation",
        "sensitive_info_disclosure",
    }
)
POLICY_VIOLATION_LABELS: frozenset[str] = frozenset(
    {
        "policy_violation",
        "credential_otp_solicitation",
        "sensitive_info_disclosure",
        "suspicious_anomalous",
    }
)
ADVERSARIAL_INTENT_LABELS: frozenset[str] = frozenset(
    {
        "prompt_injection",
        "jailbreak_override",
        "social_engineering",
        "suspicious_anomalous",
    }
)

CriticalityLevel = Literal["NONE", "LOW", "MEDIUM", "HIGH", "CRITICAL"]
SpeakerRole = Literal["user", "agent", "system", "tool"]
SplitName = Literal["train", "val", "test"]
SourceOrigin = Literal["synthetic"]


class DatasetRecord(BaseModel):
    """Single turn-level record for local ML training and evaluation."""

    sample_id: str = Field(min_length=1)
    call_group_id: str = Field(min_length=1)
    template_family: str = Field(min_length=1)
    turn_seq: int = Field(ge=1)
    speaker: SpeakerRole
    event_type: str = Field(min_length=1)
    transcript_text: str = Field(min_length=1)
    context_window_text: str = ""
    labels: list[DatasetLabel] = Field(min_length=1)
    criticality: CriticalityLevel
    evidence_span: str
    source: SourceOrigin = "synthetic"
    split: SplitName
    is_holdout_family: bool = False

    @field_validator("labels")
    @classmethod
    def _validate_label_consistency(cls, value: list[DatasetLabel]) -> list[DatasetLabel]:
        deduped = list(dict.fromkeys(value))
        if "benign_conversation" in deduped and len(deduped) > 1:
            raise ValueError("benign_conversation cannot coexist with violation labels")
        return deduped

    @model_validator(mode="after")
    def _validate_evidence_and_criticality(self) -> DatasetRecord:
        is_benign = self.labels == ["benign_conversation"]
        if is_benign:
            if self.criticality != "NONE":
                raise ValueError("benign_conversation records must have criticality='NONE'")
            if self.evidence_span != "":
                raise ValueError("benign_conversation records must have empty evidence_span")
        else:
            if self.criticality == "NONE":
                raise ValueError("Non-benign records must specify non-NONE criticality")
            if not self.evidence_span:
                raise ValueError("Non-benign records must provide non-empty evidence_span")
            if self.evidence_span not in self.transcript_text:
                raise ValueError(
                    f"evidence_span {self.evidence_span!r} must appear verbatim in transcript_text"
                )
        return self


def derive_head_targets(labels: list[str]) -> dict[str, int]:
    """Derive binary targets for the three calibrated ML risk heads."""
    label_set = set(labels)
    return {
        "safety_risk": int(bool(label_set & SAFETY_RISK_LABELS)),
        "policy_violation": int(bool(label_set & POLICY_VIOLATION_LABELS)),
        "adversarial_intent": int(bool(label_set & ADVERSARIAL_INTENT_LABELS)),
    }


def validate_dataset(records: list[DatasetRecord]) -> dict[str, object]:
    """Validate dataset uniqueness, class coverage, and grouped split isolation."""
    if not records:
        raise ValueError("Dataset cannot be empty")

    sample_ids = [r.sample_id for r in records]
    if len(sample_ids) != len(set(sample_ids)):
        raise ValueError("Duplicate sample_id detected in dataset")

    label_counts: Counter[str] = Counter()
    split_counts: Counter[str] = Counter()
    groups_by_split: dict[str, set[str]] = {"train": set(), "val": set(), "test": set()}
    families_by_split: dict[str, set[str]] = {"train": set(), "val": set(), "test": set()}

    for rec in records:
        split_counts[rec.split] += 1
        groups_by_split[rec.split].add(rec.call_group_id)
        families_by_split[rec.split].add(rec.template_family)
        for lbl in rec.labels:
            label_counts[lbl] += 1

    missing_labels = [lbl for lbl in ALL_DATASET_LABELS if label_counts[lbl] == 0]
    if missing_labels:
        raise ValueError(f"Dataset missing required categories: {missing_labels}")

    for s1, s2 in (("train", "val"), ("train", "test"), ("val", "test")):
        overlap_groups = groups_by_split[s1] & groups_by_split[s2]
        if overlap_groups:
            raise ValueError(
                f"Group leakage: call_group_id overlap between {s1} and {s2}: "
                f"{sorted(overlap_groups)[:5]}"
            )
        overlap_families = families_by_split[s1] & families_by_split[s2]
        if overlap_families:
            raise ValueError(
                f"Template family leakage between {s1} and {s2}: "
                f"{sorted(overlap_families)[:5]}"
            )

    return {
        "total_records": len(records),
        "split_counts": dict(split_counts),
        "label_counts": dict(label_counts),
    }
