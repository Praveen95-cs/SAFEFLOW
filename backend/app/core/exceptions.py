"""Domain exceptions mapped cleanly to HTTP responses in the API layer."""


class SafeflowError(Exception):
    """Base exception for SAFEFLOW domain and service errors."""


class NotFoundError(SafeflowError):
    """Raised when a requested entity does not exist."""


class ConflictError(SafeflowError):
    """Raised when a uniqueness or state conflict occurs."""


class SequenceOrderError(SafeflowError):
    """Raised when an incoming event violates sequence ordering constraints."""
