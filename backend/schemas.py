"""CELL·KB v2.0 API 请求体 Pydantic Schema 定义."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional

from pydantic import AliasChoices, BaseModel, Field


class SaveDocRequest(BaseModel):
    path: str
    content: str = ""
    allowPublicOverride: bool = Field(
        default=False,
        validation_alias=AliasChoices("allowPublicOverride", "allow_public_override"),
    )
    mode: Literal["overwrite", "append"] = "overwrite"


class CreateDocRequest(BaseModel):
    folder: str = "10-internal"
    filename: str = ""
    title: str = "未命名笔记"
    summary: str = ""
    tags: List[str] = Field(default_factory=list)
    body: str = ""


class RenameDocRequest(BaseModel):
    oldPath: str = Field(
        validation_alias=AliasChoices("oldPath", "old_path", "path"),
    )
    newFolder: str = Field(
        default="",
        validation_alias=AliasChoices("newFolder", "new_folder", "folder"),
    )
    newTitle: str = Field(
        validation_alias=AliasChoices("newTitle", "new_title", "title"),
    )


class DeleteDocRequest(BaseModel):
    path: str


class RestoreDocRequest(BaseModel):
    path: str
    id: str = Field(
        validation_alias=AliasChoices("id", "snapId", "snapshotId"),
    )


class AssetUploadRequest(BaseModel):
    docPath: str = Field(
        default="",
        validation_alias=AliasChoices("docPath", "doc_path", "path"),
    )
    filename: str
    contentBase64: str = Field(
        validation_alias=AliasChoices("contentBase64", "content_base64", "dataBase64"),
    )


class LLMTestRequest(BaseModel):
    model: str = ""


class ChatAttachment(BaseModel):
    name: str
    text: str = ""


class ChatStreamRequest(BaseModel):
    sessionId: str = Field(
        default="",
        validation_alias=AliasChoices("sessionId", "session_id"),
    )
    mode: str = "kb"  # "kb" | "bm25" | "doc"
    model: str = ""
    question: str = ""
    currentPath: str = Field(
        default="",
        validation_alias=AliasChoices("currentPath", "current_path"),
    )
    boundDocPath: str = Field(
        default="",
        validation_alias=AliasChoices("boundDocPath", "bound_doc_path"),
    )
    selectedQuote: str = Field(
        default="",
        validation_alias=AliasChoices("selectedQuote", "selected_quote"),
    )
    attachments: List[ChatAttachment] = Field(default_factory=list)
    history: List[Dict[str, Any]] = Field(default_factory=list)
    enableKbWrite: bool = Field(
        default=True,
        validation_alias=AliasChoices("enableKbWrite", "enable_kb_write"),
    )


class CreateChatSessionRequest(BaseModel):
    title: str = "新对话"
    mode: str = "kb"
    model: str = ""
    boundDocPath: str = Field(
        default="",
        validation_alias=AliasChoices("boundDocPath", "bound_doc_path"),
    )


class UpdateChatSessionRequest(BaseModel):
    title: Optional[str] = None
    pinned: Optional[bool] = None
    mode: Optional[str] = None
    model: Optional[str] = None
    boundDocPath: Optional[str] = Field(
        default=None,
        validation_alias=AliasChoices("boundDocPath", "bound_doc_path"),
    )


class ApplyKbActionRequest(BaseModel):
    actionId: str = Field(
        validation_alias=AliasChoices("actionId", "action_id"),
    )
    dismiss: bool = False
    type: Literal["create", "append", "overwrite"] = "append"
    folder: str = "10-internal"
    path: str = ""
    title: str = ""
    summary: str = ""
    tags: List[str] = Field(default_factory=list)
    content: str = ""


class OrganizeStreamRequest(BaseModel):
    rawNotes: str = Field(
        default="",
        validation_alias=AliasChoices("rawNotes", "raw_notes"),
    )
    folder: str = "10-internal"
    model: str = ""


class ExtractFileRequest(BaseModel):
    filename: str
    contentBase64: str = Field(
        validation_alias=AliasChoices("contentBase64", "content_base64"),
    )
