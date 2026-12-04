"""Tests verifying reproducibility and scale of the 100,000-call workload generator."""

from benchmarks.workload_generator import generate_synthetic_workload


def test_workload_generator_is_deterministic_with_seed() -> None:
    batch_a = list(generate_synthetic_workload(num_calls=250, seed=42))
    batch_b = list(generate_synthetic_workload(num_calls=250, seed=42))
    assert batch_a == batch_b

    scenarios = {item.scenario_type for item in batch_a}
    assert len(scenarios) == 10


def test_workload_generator_streams_100k_calls() -> None:
    count = sum(1 for _ in generate_synthetic_workload(num_calls=100_000, seed=42))
    assert count == 100_000
