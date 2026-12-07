"""Chroma index over ops notes and past-drop narratives. Use EMBEDDINGS=hash only in tests."""
from __future__ import annotations

import re
from pathlib import Path

from langchain_chroma import Chroma
from langchain_core.documents import Document

from knowledge.embeddings import get_embeddings
from knowledge.history import load

NOTES = Path(__file__).with_name("ops_notes.md")


def load_docs() -> list[Document]:
    docs = []
    for block in re.split(r"\n(?=# N\d+)", NOTES.read_text().strip()):
        head, _, body = block.partition("\n")
        nid = head.split()[1]
        docs.append(Document(page_content=f"{head[2:]}\n{body.strip()}", metadata={"id": f"N:{nid[1:]}", "kind": "ops_note"}))
    for r in load():
        docs.append(Document(page_content=r["summary"], metadata={"id": r["id"], "kind": "past_drop"}))
    return docs


class Retriever:
    def __init__(self, embeddings_kind: str | None = None) -> None:
        docs = load_docs()
        self.store = Chroma(collection_name=f"dda_{abs(hash(embeddings_kind)) % 10**6}", embedding_function=get_embeddings(embeddings_kind))
        self.store.add_documents(docs, ids=[d.metadata["id"] for d in docs])

    def search(self, query: str, k: int = 4, kind: str | None = None) -> list[dict]:
        hits = self.store.similarity_search_with_score(query, k=k, filter={"kind": kind} if kind else None)
        return [{"id": d.metadata["id"], "kind": d.metadata["kind"], "text": d.page_content, "distance": round(float(s), 4)}
                for d, s in hits]

    def search_both(self, query: str, notes: int = 3, drops: int = 2) -> list[dict]:
        """Ops notes and past drops searched separately: 36 templated past-drop narratives otherwise crowd out the 10 notes."""
        return self.search(query, notes, "ops_note") + self.search(query, drops, "past_drop")
