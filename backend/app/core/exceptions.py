"""Domain exceptions mapped cleanly to HTTP responses in the API layer."""


class SafeflowError(Exception):
    """Base exception for SAFEFLOW domain and service errors."""


class NotFoundError(SafeflowError):
    """Raised when a requested entity does not exist."""


class ConflictError(SafeflowError):
    """Raised when a uniqueness or state conflict occurs."""


class SequenceOrderError(SafeflowError):
    """Raised when an incoming event violates sequence ordering constraints."""


class ValidationError(SafeflowError):
    """Raised when uploaded media or request parameters fail format/bounds validation."""


class PayloadTooLargeError(SafeflowError):
    """Raised when an uploaded audio file exceeds the configured byte size limit."""


class UnauthorizedError(SafeflowError):
    """Raised when audio credentials or scoped access tokens are missing or invalid."""


class ForbiddenError(SafeflowError):
    """Raised when caller role or token scope lacks permission for the requested recording."""
