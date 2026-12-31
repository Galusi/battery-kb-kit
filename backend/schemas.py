"""CELL·KB v2.0 API 请求体 Pydantic Schema 定义."""

from __future__ import annotations

from typing import Any, Dict, List, Literal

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


class ChatStreamRequest(BaseModel):
    mode: str = "kb"  # "kb" | "bm25" | "doc"
    question: str = ""
    currentPath: str = Field(
        default="",
        validation_alias=AliasChoices("currentPath", "current_path"),
    )
    selectedQuote: str = Field(
        default="",
        validation_alias=AliasChoices("selectedQuote", "selected_quote"),
    )
    history: List[Dict[str, Any]] = Field(default_factory=list)


class OrganizeStreamRequest(BaseModel):
    rawNotes: str = Field(
        default="",
        validation_alias=AliasChoices("rawNotes", "raw_notes"),
    )
    folder: str = "10-internal"


class ExtractFileRequest(BaseModel):
    filename: str
    contentBase64: str = Field(
        validation_alias=AliasChoices("contentBase64", "content_base64"),
    )
