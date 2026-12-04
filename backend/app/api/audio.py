"""API routes for private call audio upload, transcription, access grants, streaming, and deletion."""

from __future__ import annotations

import re
from collections.abc import Iterator
from typing import Annotated
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    Header,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.audio.transcriber import AudioTranscriptionProvider, get_audio_transcriber
from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.llm.base import LLMProvider
from app.llm.factory import get_llm_provider
from app.schemas.audio import (
    AudioAccessGrantResponse,
    AudioDeleteResponse,
    AudioRecordingResponse,
    AudioTranscribeRequest,
    AudioUploadResponse,
    TranscriptSegmentResponse,
)
from app.services import audio_service

router = APIRouter(prefix="/calls", tags=["audio"])
DbSession = Annotated[Session, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_settings)]

_RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")


def get_audio_transcriber_dep(settings: AppSettings) -> AudioTranscriptionProvider:
    """FastAPI dependency returning the local speech-recognition provider."""
    return get_audio_transcriber(settings)


def get_llm_for_audio_dep(settings: AppSettings) -> LLMProvider:
    """FastAPI dependency returning configured LLM provider for optional ASR event ingestion."""
    return get_llm_provider(settings)


ConfiguredTranscriber = Annotated[
    AudioTranscriptionProvider, Depends(get_audio_transcriber_dep)
]
ConfiguredLLM = Annotated[LLMProvider, Depends(get_llm_for_audio_dep)]


@router.get(
    "/{call_id}/audio",
    response_model=list[AudioRecordingResponse],
)
def list_call_audio_endpoint(
    call_id: UUID,
    db: DbSession,
) -> list[AudioRecordingResponse]:
    """List non-deleted original audio recording metadata for a call."""
    rows = audio_service.list_call_audio_recordings(db, call_id)
    return [AudioRecordingResponse.model_validate(item) for item in rows]


@router.get(
    "/{call_id}/audio/segments",
    response_model=list[TranscriptSegmentResponse],
)
def list_call_audio_segments_endpoint(
    call_id: UUID,
    db: DbSession,
) -> list[TranscriptSegmentResponse]:
    """List ordered timestamped ASR segments for a call."""
    rows = audio_service.list_call_transcript_segments(db, call_id)
    return [TranscriptSegmentResponse.model_validate(item) for item in rows]


@router.post(
    "/{call_id}/audio",
    response_model=AudioUploadResponse,
    status_code=status.HTTP_201_CREATED,
)
async def upload_call_audio_endpoint(
    call_id: UUID,
    db: DbSession,
    settings: AppSettings,
    transcriber: ConfiguredTranscriber,
    llm_provider: ConfiguredLLM,
    file: Annotated[UploadFile, File()],
    auto_transcribe: Annotated[bool, Form()] = True,
    ingest_events: Annotated[bool, Form()] = False,
    training_authorized: Annotated[bool, Form()] = False,
    upload_source: Annotated[str, Form()] = "manual_upload",
    x_safeflow_role: Annotated[str | None, Header(alias="X-Safeflow-Role")] = None,
    x_safeflow_operator: Annotated[str | None, Header(alias="X-Safeflow-Operator")] = None,
    authorization: Annotated[str | None, Header(alias="Authorization")] = None,
) -> AudioUploadResponse:
    """Upload and validate an original call audio file, persist privately, and transcribe."""
    # Read bounded chunks (+1 byte) to reject oversized payloads early without buffering unbounded memory.
    max_bytes = settings.max_audio_upload_bytes
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        chunks.append(chunk)
        if total > max_bytes:
            break
    raw_bytes = b"".join(chunks)

    return audio_service.upload_call_audio(
        db,
        call_id=call_id,
        raw_bytes=raw_bytes,
        filename=file.filename,
        content_type=file.content_type,
        upload_source=upload_source[:32] or "manual_upload",
        training_authorized=training_authorized,
        auto_transcribe=auto_transcribe,
        ingest_events=ingest_events,
        role_header=x_safeflow_role,
        operator_header=x_safeflow_operator,
        authorization_header=authorization,
        settings=settings,
        transcriber=transcriber,
        llm_provider=llm_provider,
    )


@router.post(
    "/{call_id}/audio/{audio_id}/transcribe",
    response_model=AudioUploadResponse,
    status_code=status.HTTP_200_OK,
)
def transcribe_call_audio_endpoint(
    call_id: UUID,
    audio_id: UUID,
    db: DbSession,
    settings: AppSettings,
    transcriber: ConfiguredTranscriber,
    llm_provider: ConfiguredLLM,
    payload: AudioTranscribeRequest | None = None,
    x_safeflow_role: str | None = Header(default=None, alias="X-Safeflow-Role"),
    x_safeflow_operator: str | None = Header(default=None, alias="X-Safeflow-Operator"),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> AudioUploadResponse:
    """Run or retry timestamped speech recognition on an uploaded recording."""
    return audio_service.transcribe_call_audio(
        db,
        call_id=call_id,
        audio_id=audio_id,
        ingest_events=payload.ingest_events if payload is not None else False,
        role_header=x_safeflow_role,
        operator_header=x_safeflow_operator,
        authorization_header=authorization,
        settings=settings,
        transcriber=transcriber,
        llm_provider=llm_provider,
    )


@router.post(
    "/{call_id}/audio/{audio_id}/access-grant",
    response_model=AudioAccessGrantResponse,
    status_code=status.HTTP_200_OK,
)
def issue_audio_access_grant_endpoint(
    call_id: UUID,
    audio_id: UUID,
    db: DbSession,
    settings: AppSettings,
    x_safeflow_role: str | None = Header(default=None, alias="X-Safeflow-Role"),
    x_safeflow_operator: str | None = Header(default=None, alias="X-Safeflow-Operator"),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> AudioAccessGrantResponse:
    """Issue a short-lived scoped playback token for an authorized safety operator."""
    return audio_service.issue_access_grant_for_recording(
        db,
        call_id=call_id,
        audio_id=audio_id,
        role_header=x_safeflow_role,
        operator_header=x_safeflow_operator,
        authorization_header=authorization,
        settings=settings,
    )


@router.get("/{call_id}/audio/{audio_id}/stream")
def stream_call_audio_endpoint(
    call_id: UUID,
    audio_id: UUID,
    request: Request,
    db: DbSession,
    settings: AppSettings,
    grant: str | None = Query(default=None),
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_safeflow_role: str | None = Header(default=None, alias="X-Safeflow-Role"),
) -> Response:
    """Stream private original call audio with HTTP Range support only after token authorization."""
    audio_path, rec = audio_service.open_authorized_audio_stream(
        db,
        call_id=call_id,
        audio_id=audio_id,
        authorization_header=authorization,
        grant_query=grant,
        role_header=x_safeflow_role,
        settings=settings,
    )

    file_size = audio_path.stat().st_size
    range_header = request.headers.get("range")
    start = 0
    end = file_size - 1
    status_code = status.HTTP_200_OK

    if range_header:
        match = _RANGE_RE.match(range_header.strip())
        if not match:
            return Response(status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE)
        start_str, end_str = match.groups()
        if start_str == "" and end_str == "":
            return Response(status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE)
        if start_str == "":
            suffix_len = int(end_str)
            start = max(0, file_size - suffix_len)
        else:
            start = int(start_str)
            end = int(end_str) if end_str else file_size - 1

        if start >= file_size or end < start:
            return Response(
                status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
                headers={"Content-Range": f"bytes */{file_size}"},
            )
        end = min(end, file_size - 1)
        status_code = status.HTTP_206_PARTIAL_CONTENT

    content_length = (end - start) + 1

    def _iter_file(chunk_size: int = 64 * 1024) -> Iterator[bytes]:
        with open(audio_path, "rb") as fh:
            fh.seek(start)
            remaining = content_length
            while remaining > 0:
                buf = fh.read(min(chunk_size, remaining))
                if not buf:
                    break
                remaining -= len(buf)
                yield buf

    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(content_length),
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": f'inline; filename="{rec.original_filename}"',
    }
    if status_code == status.HTTP_206_PARTIAL_CONTENT:
        headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"

    return StreamingResponse(
        _iter_file(),
        status_code=status_code,
        media_type=rec.content_type,
        headers=headers,
    )


@router.delete(
    "/{call_id}/audio/{audio_id}",
    response_model=AudioDeleteResponse,
    status_code=status.HTTP_200_OK,
)
def delete_call_audio_endpoint(
    call_id: UUID,
    audio_id: UUID,
    db: DbSession,
    settings: AppSettings,
    x_safeflow_role: str | None = Header(default=None, alias="X-Safeflow-Role"),
    x_safeflow_operator: str | None = Header(default=None, alias="X-Safeflow-Operator"),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> AudioDeleteResponse:
    """Delete an original voice recording cleanly and clear stale finding timestamps."""
    return audio_service.delete_call_audio(
        db,
        call_id=call_id,
        audio_id=audio_id,
        role_header=x_safeflow_role,
        operator_header=x_safeflow_operator,
        authorization_header=authorization,
        settings=settings,
    )
